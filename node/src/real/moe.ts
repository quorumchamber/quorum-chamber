// A real mixture-of-experts transformer (attention with q/k norms and rotary positions, a softmax router picking a few
// SwiGLU experts in every layer: the layout of OLMoE and of Qwen3 MoE), split the Quorum way. The floor keeps the embeddings,
// attention, router and output head; every routed expert is a seat that can live on another machine.
//
// The numbers follow arena.ts: integer dot products, fixed-order float64 everywhere else, so the floor gets the same
// bits whether an expert ran here or on a holder's machine.
import { createHash } from 'node:crypto';
import { Ahead, type Usual } from '../ahead.ts';
import type { Pen } from '../form.ts';
import { Arena, evened, matmul, middle, narrow, quantMatrixBf16, type QBatch, type QMatrix } from './arena.ts';
import { Past, Rows } from './past.ts';
import { pool, type TensorSource } from './source.ts';
import type { Tokenizer } from './tokenizer.ts';

export type MoeConfig = {
  name: string;
  repo: string;
  revision: string;
  license: string;
  hidden: number;
  inter: number;
  layers: number;
  experts: number;
  topK: number;
  heads: number;
  /** Fewer than `heads` when neighbouring heads share their keys and values. */
  kvHeads?: number;
  headDim: number;
  /** The q and k norms cover one head at a time, not all of them at once. */
  normPerHead?: boolean;
  vocab: number;
  eps: number;
  theta: number;
  normTopK: boolean;
  bos: number;
  eos: number[];
  /** Words a conversation has room for when nobody says otherwise, and the most the model was made for. */
  maxCtx: number;
  longest?: number;
  /** How this model marks who is speaking. */
  chat?: 'olmoe' | 'chatml';
};

export const OLMOE: MoeConfig = {
  name: 'OLMoE-1B-7B-0125-Instruct',
  repo: 'allenai/OLMoE-1B-7B-0125-Instruct',
  revision: 'b89a7c4bc24fb9e55ce2543c9458ce0ca5c4650e',
  license: 'Apache-2.0',
  hidden: 2048,
  inter: 1024,
  layers: 16,
  experts: 64,
  topK: 8,
  heads: 16,
  headDim: 128,
  vocab: 50304,
  eps: 1e-5,
  theta: 10000,
  normTopK: false,
  bos: 50279,
  eos: [50279],
  maxCtx: 1024,
  longest: 4096,
};

/** The next chamber on the road: 6,144 seats. Numbers from the model's own config.json and generation_config.json. */
export const QWEN30: MoeConfig = {
  name: 'Qwen3-30B-A3B',
  repo: 'Qwen/Qwen3-30B-A3B',
  revision: 'ad44e777bcd18fa416d9da3bd8f70d33ebb85d39',
  license: 'Apache-2.0',
  hidden: 2048,
  inter: 768,
  layers: 48,
  experts: 128,
  topK: 8,
  heads: 32,
  kvHeads: 4,
  headDim: 128,
  normPerHead: true,
  vocab: 151936,
  eps: 1e-6,
  theta: 1_000_000,
  normTopK: true,
  bos: 151643,
  eos: [151645, 151643],
  maxCtx: 1024,
  longest: 4096,
  chat: 'chatml',
};

export const seatCount = (c: MoeConfig) => c.layers * c.experts;
export const seatOf = (c: MoeConfig, layer: number, expert: number) => layer * c.experts + expert;
export const placeOf = (c: MoeConfig, seat: number) => ({ layer: Math.floor(seat / c.experts), expert: seat % c.experts });
export const expertBytes = (c: MoeConfig) => 3 * c.inter * c.hidden;
export const kvDim = (c: MoeConfig) => (c.kvHeads ?? c.heads) * c.headDim;
/** What the floor keeps as int8 rows: both word tables and every layer's attention. */
export const floorBytes = (c: MoeConfig) => 2 * c.hidden * (c.vocab + c.layers * (c.heads * c.headDim + kvDim(c)));

/** The models this code runs, by the name `serve.ts` and the bench take. */
export const MODELS: Record<string, MoeConfig> = { olmoe: OLMOE, qwen30: QWEN30 };

const L = (l: number) => `model.layers.${l}`;
export const expertTensors = (c: MoeConfig, seat: number) => {
  const { layer, expert } = placeOf(c, seat);
  const p = `${L(layer)}.mlp.experts.${expert}`;
  return { gate: `${p}.gate_proj.weight`, up: `${p}.up_proj.weight`, down: `${p}.down_proj.weight` };
};

export type Expert = { seat: number; gate: QMatrix; up: QMatrix; down: QMatrix };

export async function loadExpert(a: Arena, src: TensorSource, c: MoeConfig, seat: number): Promise<Expert> {
  const n = expertTensors(c, seat);
  const [g, u, d] = await Promise.all([src.read(n.gate), src.read(n.up), src.read(n.down)]);
  return { seat, gate: quantMatrixBf16(a, g, c.inter, c.hidden), up: quantMatrixBf16(a, u, c.inter, c.hidden), down: quantMatrixBf16(a, d, c.hidden, c.inter) };
}

/** The bytes a seat holds, in the order the weights root hashes them: int8 rows, then the row scales. */
export function expertLeaf(a: Arena, e: Expert): Buffer {
  const h = createHash('sha256').update('quorum/expert/1');
  for (const m of [e.gate, e.up, e.down]) {
    h.update(a.i8(m.ptr, m.rows * m.cols));
    h.update(new Uint8Array(m.scale.buffer, m.scale.byteOffset, m.scale.byteLength));
  }
  return h.digest();
}

/** One expert over a batch of tokens. Each token's answer depends only on that token, so batching never changes bits. */
export function runExpert(a: Arena, c: MoeConfig, e: Expert, x: QBatch): Float32Array {
  return Float32Array.from(matmul(a, e.down, middle(a, matmul(a, e.gate, x), matmul(a, e.up, x), c.inter)));
}

/** Who answers an expert layer: this machine, or holders over the network. Outputs follow `jobs`. */
export type ExpertJob = { seat: number; tok: number };
export type ExpertCall = (layer: number, x: QBatch, jobs: ExpertJob[]) => Promise<Float32Array[]>;

/** Experts kept in this process. */
export class LocalExperts {
  readonly held = new Map<number, Expert>();
  constructor(readonly a: Arena, readonly c: MoeConfig) {}

  async load(src: TensorSource, seats: number[], concurrency = 4, onLoad?: (done: number) => void) {
    let done = 0;
    await pool(seats, concurrency, async (s) => {
      this.held.set(s, await loadExpert(this.a, src, this.c, s));
      onLoad?.(++done);
    });
  }

  answer(x: QBatch, jobs: ExpertJob[], lie = false): Float32Array[] {
    const bySeat = new Map<number, number[]>();
    jobs.forEach((j, i) => bySeat.set(j.seat, [...(bySeat.get(j.seat) ?? []), i]));
    const out: Float32Array[] = new Array(jobs.length);
    const n = this.c.hidden;
    for (const [seat, idx] of bySeat) {
      const e = this.held.get(seat);
      if (!e) throw new Error(`seat ${seat} is not held here`);
      const sub = subBatch(x, idx.map((i) => jobs[i].tok));
      const y = runExpert(this.a, this.c, e, sub);
      idx.forEach((i, k) => {
        const v = y.slice(k * n, (k + 1) * n);
        if (lie) v[0] += 1e-3;
        out[i] = v;
      });
    }
    return out;
  }

  call: ExpertCall = async (_layer, x, jobs) => this.answer(x, jobs);
}

/** Every expert on one machine: more than one arena can hold, so the experts are spread over several. The answers are
 *  the same bytes as any single arena's, because each expert runs entirely inside the arena that holds it. */
export class ShardedExperts {
  readonly held = new Map<number, Expert>();
  private where = new Map<number, LocalExperts>();
  constructor(readonly c: MoeConfig, readonly perArena = 256) {}

  async load(src: TensorSource, seats: number[], concurrency = 4, onLoad?: (done: number) => void) {
    let done = 0;
    for (let i = 0; i < seats.length; i += this.perArena) {
      const chunk = seats.slice(i, i + this.perArena);
      const a = new Arena();
      a.reserve(chunk.length * expertBytes(this.c) + (1 << 20));
      const part = new LocalExperts(a, this.c);
      await part.load(src, chunk, concurrency, () => onLoad?.(++done));
      for (const s of chunk) {
        this.where.set(s, part);
        this.held.set(s, part.held.get(s)!);
      }
    }
  }

  leaf(seat: number) {
    const part = this.where.get(seat);
    if (!part) throw new Error(`seat ${seat} is not held here`);
    return expertLeaf(part.a, part.held.get(seat)!);
  }

  answer(x: QBatch, jobs: ExpertJob[]): Float32Array[] {
    const byPart = new Map<LocalExperts, number[]>();
    jobs.forEach((j, i) => {
      const part = this.where.get(j.seat);
      if (!part) throw new Error(`seat ${j.seat} is not held here`);
      byPart.set(part, [...(byPart.get(part) ?? []), i]);
    });
    const out: Float32Array[] = new Array(jobs.length);
    for (const [part, idx] of byPart) part.answer(x, idx.map((i) => jobs[i])).forEach((o, k) => (out[idx[k]] = o));
    return out;
  }

  call: ExpertCall = async (_layer, x, jobs) => this.answer(x, jobs);
}

/** Some vectors of each of these batches, one after the other in a new one. */
export function joined(some: { x: QBatch; toks: number[] }[]): QBatch {
  if (some.length === 1) return subBatch(some[0].x, some[0].toks);
  const { n } = some[0].x, t = some.reduce((s, o) => s + o.toks.length, 0), q = new Int16Array(t * n), scale = new Float64Array(t);
  let k = 0;
  for (const { x, toks } of some) for (const tok of toks) { q.set(x.q.subarray(tok * n, (tok + 1) * n), k * n); scale[k++] = x.scale[tok]; }
  return { q, scale, t, n };
}

export function subBatch(x: QBatch, toks: number[]): QBatch {
  const q = new Int16Array(toks.length * x.n);
  const scale = new Float64Array(toks.length);
  toks.forEach((t, k) => {
    q.set(x.q.subarray(t * x.n, (t + 1) * x.n), k * x.n);
    scale[k] = x.scale[t];
  });
  return { q, scale, t: toks.length, n: x.n };
}

type LayerW = { inNorm: Float64Array; postNorm: Float64Array; q: QMatrix; k: QMatrix; v: QMatrix; o: QMatrix; qNorm: Float64Array; kNorm: Float64Array };
export type FloorW = { c: MoeConfig; embed: QMatrix; head: QMatrix; norm: Float64Array; layers: LayerW[]; routers: Rows; invFreq: Float64Array };

const f64 = (bytes: Uint8Array) => {
  const n = bytes.length >> 1;
  const out = new Float64Array(n);
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  for (let i = 0; i < n; i++) {
    u[0] = (bytes[2 * i] | (bytes[2 * i + 1] << 8)) << 16;
    out[i] = f[0];
  }
  return out;
};

/** Everything that is not a routed expert. About 0.5 GB once quantised. */
export async function loadFloor(a: Arena, src: TensorSource, c: MoeConfig, onStep?: (what: string) => void): Promise<FloorW> {
  const read = (n: string) => src.read(n);
  onStep?.('embeddings');
  const embed = quantMatrixBf16(a, await read('model.embed_tokens.weight'), c.vocab, c.hidden);
  onStep?.('output head');
  const head = quantMatrixBf16(a, await read('lm_head.weight'), c.vocab, c.hidden);
  const norm = f64(await read('model.norm.weight'));
  const layers: LayerW[] = [], routers: Float64Array[] = [];
  const hk = c.heads * c.headDim, kv = kvDim(c);
  for (let l = 0; l < c.layers; l++) {
    onStep?.(`layer ${l + 1} of ${c.layers}`);
    const p = L(l);
    const [inN, postN, q, k, v, o, qn, kn, r] = await Promise.all(
      ['input_layernorm', 'post_attention_layernorm', 'self_attn.q_proj', 'self_attn.k_proj', 'self_attn.v_proj', 'self_attn.o_proj', 'self_attn.q_norm', 'self_attn.k_norm', 'mlp.gate'].map((n) => read(`${p}.${n}.weight`)),
    );
    layers.push({
      inNorm: f64(inN), postNorm: f64(postN),
      q: quantMatrixBf16(a, q, hk, c.hidden), k: quantMatrixBf16(a, k, kv, c.hidden), v: quantMatrixBf16(a, v, kv, c.hidden), o: quantMatrixBf16(a, o, c.hidden, hk),
      qNorm: f64(qn), kNorm: f64(kn),
    });
    routers.push(f64(r));
  }
  const half = c.headDim / 2;
  const invFreq = Float64Array.from({ length: half }, (_, i) => 1 / Math.pow(c.theta, (2 * i) / c.headDim));
  return { c, embed, head, norm, layers, routers: new Rows(routers, c.experts, c.hidden), invFreq };
}

/** Queries or keys, one position after the other in `x`: normed the way the model does it, all heads of a position together or
 *  each on its own, then every head turned by the angles of its position. Changes `x`. */
function place(a: Arena, x: Float64Array, w: Float64Array, c: MoeConfig, heads: number, cos: Float64Array, sin: Float64Array) {
  const n = c.headDim, wide = heads * n, t = x.length / wide, per = c.normPerHead ? n : wide, half = n / 2;
  if (a.job) return a.job(4, [a.place(x), a.place(w), heads, n, per, c.eps, a.place(cos), a.place(sin)], t, x.length * 8);
  for (let o = 0; o < x.length; o += per) x.set(evened(x.subarray(o, o + per), w, c.eps), o);
  for (let i = 0; i < t; i++) turn(x.subarray(i * wide, (i + 1) * wide), n, cos.subarray(i * half, (i + 1) * half), sin.subarray(i * half, (i + 1) * half));
}

/** Turns every head of `x` by the angles of its position. */
function turn(x: Float64Array, n: number, cos: Float64Array, sin: Float64Array) {
  const half = n / 2;
  for (let o = 0; o < x.length; o += n) for (let d = 0; d < half; d++) {
    const a = x[o + d], b = x[o + d + half];
    x[o + d] = a * cos[d] - b * sin[d];
    x[o + d + half] = b * cos[d] + a * sin[d];
  }
}

/** The context a conversation builds: keys and values per layer. It never leaves the floor. */
export class Session {
  pos = 0;
  /** The token at every position read so far. */
  tokens: number[] = [];
  /** Time this machine itself has worked on it, the experts not counted. */
  workMs = 0;
  readonly past: Past;
  /** `gone`: seats nobody is sitting in, one entry a seat. The gate chooses among the others. `room`: the words it can come to. */
  constructor(readonly c: MoeConfig, readonly gone?: Uint8Array, readonly room = c.maxCtx) {
    if (gone && gone.length !== seatCount(c)) throw new Error(`${gone.length} entries for ${seatCount(c)} seats`);
    this.past = new Past({ ...c, maxCtx: room });
  }

  /** Keep the first n positions. Each position depends only on the ones before it, so they stay exact. */
  truncate(n: number) {
    if (n < 0 || n > this.pos) throw new Error(`cannot keep ${n} of ${this.pos} positions`);
    this.pos = n;
    this.tokens.length = n;
  }

  /** A new session that starts with a copy of this one's first n positions, with this much room or as much as this one has. */
  copy(n = this.pos, room = this.room): Session {
    if (n > this.pos) throw new Error(`cannot copy ${n} of ${this.pos} positions`);
    const s = new Session(this.c, this.gone, room);
    s.past.copy(this.past, n);
    s.pos = n;
    s.tokens = this.tokens.slice(0, n);
    return s;
  }
}

/** How many tokens two sequences share from the start. */
export function shared(a: readonly number[], b: readonly number[]) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

export type Route = { seats: number[]; weights: number[] };
/** `after`: what the model wants after each token it was asked about. */
export type Forward = { logits: Float64Array; routes: Route[][]; after: Float64Array[] };

/** The seats one word calls in a layer, from what the gate gives every seat of it. */
function route(c: MoeConfig, logits: Float64Array, layer: number, gone?: Uint8Array): Route {
  const here = [...Array(c.experts).keys()].filter((e) => !gone?.[seatOf(c, layer, e)]);
  if (!here.length) throw new Error(`layer ${layer}: every seat is empty`);
  let max = -Infinity;
  for (const e of here) if (logits[e] > max) max = logits[e];
  let sum = 0;
  const p = new Float64Array(c.experts);
  for (const e of here) sum += p[e] = Math.exp(logits[e] - max);
  for (const e of here) p[e] /= sum;
  const top = here.sort((a, b) => p[b] - p[a] || a - b).slice(0, c.topK).sort((a, b) => a - b);
  let norm = 1;
  if (c.normTopK) norm = top.reduce((s, e) => s + p[e], 0);
  return { seats: top.map((e) => seatOf(c, layer, e)), weights: top.map((e) => p[e] / norm) };
}

/** How far one chunk of a prompt has got. The chunk after it may enter a layer once this one's words are down in it. */
class Way {
  private behind = 0;
  private why: Error | null = null;
  private waiting: (() => void)[] = [];

  passed() { this.behind++; this.wake(); }
  failed(e: Error) { this.why = e; this.wake(); }
  private wake() { const all = this.waiting; this.waiting = []; for (const go of all) go(); }

  async past(layer: number) {
    while (this.behind <= layer && !this.why) await new Promise<void>((go) => this.waiting.push(go));
    if (this.why) throw this.why;
  }
}

/**
 * Run `tokens` (the next positions of the session) through the model. Returns the logits of the last token and,
 * for every token, the seats each layer called. With `each`, the logits after every token too, or after some of them.
 */
export async function forward(a: Arena, f: FloorW, s: Session, tokens: number[], experts: ExpertCall, each: boolean | number[] = false): Promise<Forward> {
  const [r] = await pass(a, f, [{ s, from: s.pos, tokens, experts, say: sayOf(each) }]);
  s.pos += tokens.length;
  s.tokens.push(...tokens);
  return r;
}

/** The next words of one conversation, starting at position `from`. `say`: which of them its logits are wanted after. */
type Part = { s: Session; from: number; tokens: number[]; experts: ExpertCall; say: 'each' | 'last' | 'none' | number[] };
const sayOf = (each: boolean | number[]): Part['say'] => (each === true ? 'each' : each || 'last');

/**
 * One way through every layer, for one conversation or several. The weights are read once for all of them. What a word
 * becomes depends on its own conversation only, so the bits are the same in any company.
 */
async function pass(a: Arena, f: FloorW, parts: Part[], before?: Way, mine?: Way): Promise<Forward[]> {
  const c = f.c, tokens = parts.flatMap((p) => p.tokens), t = tokens.length;
  let since = performance.now();
  /** Everything here between two waits is this machine's own work, shared by the words it was for. */
  const spent = () => { const ms = performance.now() - since; for (const p of parts) p.s.workMs += (ms * p.tokens.length) / t; };
  const away = async <T>(p: Promise<T>) => { spent(); try { return await p; } finally { since = performance.now(); } };
  for (const { s, from, tokens } of parts) if (from + tokens.length > s.room) throw new Error(`context is full (${s.room} tokens)`);
  const n = c.hidden, hk = c.heads * c.headDim, kv = kvDim(c), kept = kv / c.headDim, half = c.headDim / 2;
  /** Where each conversation's words begin among all of them, and the place of every word in its own conversation. */
  const starts: number[] = [], places: number[] = [];
  for (const p of parts) { starts.push(places.length); p.tokens.forEach((_, i) => places.push(p.from + i)); }
  /** The words, one after the other. */
  const x = new Float64Array(t * n), word = (v: Float64Array, i: number) => v.subarray(i * n, (i + 1) * n);
  const of = (v: Float64Array, i: number, wide: number) => v.subarray(starts[i] * wide, (starts[i] + parts[i].tokens.length) * wide);
  tokens.forEach((tok, i) => {
    const row = a.i8(f.embed.ptr + tok * n, n), sc = f.embed.scale[tok], to = word(x, i);
    for (let d = 0; d < n; d++) to[d] = row[d] * sc;
  });
  const routes: Route[][] = tokens.map(() => []);
  const inv = 1 / Math.sqrt(c.headDim);
  const angle = (f64: (v: number) => number) => Float64Array.from({ length: t * half }, (_, i) => f64(places[Math.floor(i / half)] * f.invFreq[i % half]));
  const cos = angle(Math.cos), sin = angle(Math.sin);

  for (let l = 0; l < c.layers; l++) {
    if (before) await away(before.past(l));
    const w = f.layers[l], xb = narrow(a, x, n, w.inNorm, c.eps).x;
    const q = matmul(a, w.q, xb), k = matmul(a, w.k, xb), v = matmul(a, w.v, xb);
    place(a, q, w.qNorm, c, c.heads, cos, sin);
    place(a, k, w.kNorm, c, kept, cos, sin);
    // Each word looks no further than itself, so it makes no difference that the ones after it are there already.
    parts.forEach(({ s, from }, i) => s.past.putAll(l, from, of(k, i, kv), of(v, i, kv), a.job));
    const looks = Past.attendEach(l, parts.map(({ s, from }, i) => ({ past: s.past, queries: of(q, i, hk), count: from + 1 })), inv, a.job);
    mine?.passed();
    let seen = looks[0];
    if (looks.length > 1) { seen = new Float64Array(t * hk); looks.forEach((o, i) => seen.set(o, starts[i] * hk)); }
    const proj = matmul(a, w.o, narrow(a, seen, hk).x);
    for (let d = 0; d < x.length; d++) x[d] += proj[d];

    const { y: xn, x: sent } = narrow(a, x, n, w.postNorm, c.eps), gates = f.routers.timesAll(l, xn, a.job), { stride } = f.routers;
    const rs: Route[] = [], asked = parts.map((p, i) => {
      const from = starts[i], jobs: ExpertJob[] = [];
      p.tokens.forEach((_, tok) => {
        const r = route(c, gates.subarray((from + tok) * stride, (from + tok + 1) * stride), l, p.s.gone);
        routes[from + tok].push(r);
        rs.push(r);
        for (const seat of r.seats) jobs.push({ seat, tok });
      });
      const part: QBatch = parts.length === 1 ? sent : { q: sent.q.subarray(from * n, (from + p.tokens.length) * n), scale: sent.scale.subarray(from, from + p.tokens.length), t: p.tokens.length, n };
      return p.experts(l, part, jobs).then((outs) => {
        if (outs.length !== jobs.length) throw new Error(`layer ${l}: asked for ${jobs.length} expert answers, got ${outs.length}`);
        if (outs.some((o) => o.length !== n)) throw new Error(`layer ${l}: an expert answer has the wrong size`);
        return outs;
      });
    });
    const outs = (await away(Promise.all(asked))).flat();
    const many = rs[0].seats.length;
    if (a.job && rs.every((r) => r.seats.length === many)) {
      const where = Float64Array.from(outs, (o) => a.place(o)), weights = Float64Array.from(rs.flatMap((r) => r.weights));
      a.job(5, [a.place(x), n, a.place(where), a.place(weights), many], t, outs.length * n);
      continue;
    }
    let j = 0;
    for (let i = 0; i < t; i++) {
      const y = new Float64Array(n), to = word(x, i);
      for (const wgt of rs[i].weights) {
        const o = outs[j++];
        for (let d = 0; d < n; d++) y[d] += wgt * o[d];
      }
      for (let d = 0; d < n; d++) to[d] += y[d];
    }
  }
  // The words whose logits somebody wants, one after the other.
  const ends = parts.map((p, i) => (p.say === 'none' ? [] : p.say === 'last' ? [starts[i] + p.tokens.length - 1] : (p.say === 'each' ? [...p.tokens.keys()] : p.say).map((k) => starts[i] + k))), all = ends.flat(), size = f.head.rows;
  let last = x;
  if (all.length < t) { last = new Float64Array(all.length * n); all.forEach((at, i) => last.set(word(x, at), i * n)); }
  const said = all.length ? matmul(a, f.head, narrow(a, last, n, f.norm, c.eps).x) : last;
  let at = 0;
  const out = parts.map((p, i): Forward => {
    const all = ends[i].map(() => said.slice(at * size, ++at * size)), after: Float64Array[] = [];
    if (p.say !== 'last') ends[i].forEach((end, k) => { after[end - starts[i]] = all[k]; });
    return { logits: all.at(-1) ?? new Float64Array(0), routes: routes.slice(starts[i], starts[i] + p.tokens.length), after };
  });
  spent();
  return out;
}

/** Words that go through the layers in one round at most, and a question short enough to be read in one with everybody's next words. */
const ROUND = 64, SHORT = 32;

/**
 * Conversations going at the same time, moved along together: everybody's next word goes through the layers in one round, so
 * the weights are read once for all of them and a machine gets one call instead of one from each. While a round waits for its
 * seats, another one works.
 */
export class Together {
  private waiting: { part: Part; ok: (r: Forward) => void; no: (e: Error) => void }[] = [];
  /** Rounds under way, and the conversations in them. */
  private under = 0;
  private count = 0;
  private soon = false;
  /** The most conversations that ever shared a round. */
  most = 0;

  constructor(private readonly a: Arena, private readonly f: FloorW, private readonly rounds = 2) {}

  /** What `forward` does, in company. */
  async forward(s: Session, tokens: number[], experts: ExpertCall, each: boolean | number[] = false): Promise<Forward> {
    const r = await new Promise<Forward>((ok, no) => {
      this.waiting.push({ part: { s, from: s.pos, tokens, experts, say: sayOf(each) }, ok, no });
      this.plan();
    });
    s.pos += tokens.length;
    s.tokens.push(...tokens);
    return r;
  }

  /** The next round starts when everything that is happening now has happened, so whoever is about to ask is in it. */
  private plan() {
    if (this.soon || !this.waiting.length || this.under >= this.rounds) return;
    this.soon = true;
    setImmediate(() => { this.soon = false; this.start(); });
  }

  private start() {
    // As many as leave the other rounds as full as this one.
    const known = this.waiting.length + this.count, seats = Math.ceil(known / this.rounds), now: typeof this.waiting = [];
    let words = 0;
    while (this.waiting.length && now.length < seats && (!now.length || words + this.waiting[0].part.tokens.length <= ROUND)) { const w = this.waiting.shift()!; words += w.part.tokens.length; now.push(w); }
    this.under++;
    this.count += now.length;
    this.most = Math.max(this.most, now.length);
    void pass(this.a, this.f, now.map((w) => w.part)).then((all) => all.forEach((r, i) => now[i].ok(r)), async (e: Error) => {
      // One of them leaned on a machine that failed. The others go on by themselves, from where they were.
      if (now.length === 1) return now[0].no(e);
      for (const w of now) await pass(this.a, this.f, [w.part]).then(([r]) => w.ok(r), w.no);
    }).finally(() => { this.under--; this.count -= now.length; this.plan(); });
    this.plan();
  }
}

/** sfc32 seeded from a string: the same seed draws the same numbers everywhere. */
export function seeded(seed: string) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  let a = h1 >>> 0, b = h2 >>> 0, cc = h3 >>> 0, d = h4 >>> 0;
  return () => {
    a >>>= 0; b >>>= 0; cc >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (cc + (cc << 3)) | 0;
    cc = (cc << 21) | (cc >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    cc = (cc + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/**
 * The `k` highest logits, highest first, lower id first on a tie: the same list as sorting every id and keeping the
 * first `k`, in one pass instead of a sort of the whole vocabulary.
 */
export function topIds(logits: Float64Array, k: number): number[] {
  const ids: number[] = [];
  for (let i = 0; i < logits.length; i++) {
    const v = logits[i];
    if (ids.length === k && !(v > logits[ids[k - 1]])) continue;
    let lo = 0;
    let hi = ids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (logits[ids[mid]] >= v) lo = mid + 1;
      else hi = mid;
    }
    ids.splice(lo, 0, i);
    if (ids.length > k) ids.pop();
  }
  return ids;
}

/** The highest of the tokens that fit, by the same rule. When none of the first `k` does, every token is looked at. */
function fitting(logits: Float64Array, k: number, fits: (id: number) => boolean): number[] {
  const ids = topIds(logits, k).filter(fits);
  return ids.length ? ids : topIds(logits.map((v, id) => (fits(id) ? v : -Infinity)), k).filter((id) => logits[id] > -Infinity && fits(id));
}

/** Temperature and nucleus sampling over the top 64 tokens; temperature 0 is greedy. Lower id wins a tie. `fits`: the tokens it may be. */
export function sample(logits: Float64Array, temperature: number, topP: number, rand: () => number, fits?: (id: number) => boolean): number {
  const ids = fits ? fitting(logits, 64, fits) : topIds(logits, 64);
  if (!ids.length) throw new Error('no token fits here');
  if (temperature <= 0) return ids[0];
  const max = logits[ids[0]];
  const p = ids.map((i) => Math.exp((logits[i] - max) / temperature));
  const sum = p.reduce((s, v) => s + v, 0);
  let acc = 0;
  let cut = ids.length;
  for (let i = 0; i < ids.length; i++) {
    acc += p[i] / sum;
    if (acc >= topP) {
      cut = i + 1;
      break;
    }
  }
  const kept = p.slice(0, cut);
  const ks = kept.reduce((s, v) => s + v, 0);
  let x = rand() * ks;
  for (let i = 0; i < cut; i++) if ((x -= kept[i]) < 0) return ids[i];
  return ids[cut - 1];
}

/** `ahead`: words tried in one pass at most, when the conversation repeats itself or `usual` knows what comes next (src/ahead.ts). The answer and its fingerprint are the same without it. `together`: whom it shares its rounds with. */
export type GenOptions = { maxNew: number; temperature: number; topP: number; seed: string; chunk?: number; pace?: Pace; ahead?: number; usual?: Usual; together?: Together; pen?: Pen };
/** `place`: which word of its pass this is, of how many. The first carries the pass's time and what its wrong guesses called. `given`: the form put it there, not the model. */
export type GenStep = { index: number; token: number; routes: Route[][]; prefill: boolean; ms: number; place?: [number, number]; wasted?: Route[][]; given?: boolean };
export type GenResult = { tokens: number[]; fingerprint: string; session: Session; reused: number; ahead: Ahead['tally'] };

/** Tokens of a form that go through in one pass at most. */
const GIVEN = 32;
/** Chunks of one prompt under way at the same time. While the experts work on one, this machine works on the next. */
const TOGETHER = 4;
/** How the next part of a prompt is read: the tokens of a chunk, and how many chunks are under way. Others' words wait for a chunk in every layer, so a small one keeps them going. */
export type Pace = () => { chunk: number; under: number };

/**
 * Read `tokens` into the session in chunks, and return what the model wants after the last one. Neither the chunks nor
 * having several under way changes a bit: every position depends only on earlier ones, and a chunk enters a layer only
 * when all of those are there. `enough` ends it early: what is under way still lands, and the session stands there.
 * `pace` is asked before every chunk. Tokens put at the end of `tokens` before the last chunk has landed are read as well.
 */
export async function prefill(a: Arena, f: FloorW, s: Session, tokens: number[], experts: ExpertCall, chunk = 64, onStep?: (s: GenStep) => void | Promise<void>, enough?: () => boolean, pace: Pace = () => ({ chunk, under: TOGETHER })) {
  const under: { part: number[]; run: Promise<Forward> }[] = [];
  let r: Forward | null = null, before: Way | undefined, since = performance.now();
  const land = async () => {
    const { part, run } = under[0], at = s.pos;
    r = await run;
    under.shift();
    s.pos += part.length;
    s.tokens.push(...part);
    const ms = performance.now() - since;
    since = performance.now();
    await onStep?.({ index: at, token: part[part.length - 1], routes: r.routes, prefill: true, ms });
  };
  try {
    for (let i = 0; ;) {
      if (i >= tokens.length) { if (!under.length) break; await land(); continue; }
      let now = pace();
      while (under.length >= now.under) { await land(); now = pace(); }
      if (enough?.()) break;
      const part = tokens.slice(i, i + now.chunk), mine = new Way(), from = s.pos + under.reduce((n, u) => n + u.part.length, 0);
      const run = pass(a, f, [{ s, from, tokens: part, experts, say: i + part.length >= tokens.length ? 'last' : 'none' }], before, mine).then(([r]) => r);
      run.catch((e: Error) => mine.failed(e));
      under.push({ part, run });
      before = mine;
      i += part.length;
    }
    while (under.length) await land();
  } catch (e) {
    await Promise.allSettled(under.map((u) => u.run));
    throw e;
  }
  return r as Forward | null;
}

/**
 * Feed a prompt, then sample until an end token or `maxNew`. The fingerprint covers every logit the run produced.
 * Pass a session that has already read the start of this prompt and only the rest is read; the bits are the same.
 */
export async function generate(a: Arena, f: FloorW, prompt: number[], experts: ExpertCall, o: GenOptions, onStep?: (s: GenStep) => void | Promise<void>, from?: Session): Promise<GenResult> {
  if (!prompt.length) throw new Error('empty prompt');
  const s = from ?? new Session(f.c);
  const reused = Math.min(shared(s.tokens, prompt), prompt.length - 1);
  s.truncate(reused);
  const rand = seeded(o.seed);
  const fp = createHash('sha256');
  const out: number[] = [];
  const ahead = new Ahead(o.ahead ?? 0, o.usual), pen = o.pen;
  /** Which words of the answer the form put there. */
  const gave = new Set<number>();
  /** The next word, or nothing when the answer is as long as it may be after `read` positions. */
  const draw = (logits: Float64Array | undefined, read: number) => {
    if (out.length >= o.maxNew || read >= s.room) return undefined;
    const id = pen?.full ? f.c.eos[0] : pen?.next(Math.min(o.maxNew - out.length, s.room - read));
    if (id !== undefined) { gave.add(out.length); out.push(id); return id; }
    if (!logits) throw new Error('the model was not asked here');
    fp.update(new Uint8Array(logits.buffer, logits.byteOffset, logits.byteLength));
    const said = sample(logits, o.temperature, o.topP, rand, pen?.fits);
    out.push(pen?.take(said) ?? said);
    return out.at(-1)!;
  };
  /** What the form says comes next, as much of it as may go through in one pass. */
  const given = (at = s.pos + 1) => {
    const ids: number[] = [];
    while (pen && !pen.full && ids.length < GIVEN) {
      const left = Math.min(o.maxNew - out.length, s.room - at - ids.length), id = left > 0 ? pen.next(left) : undefined;
      if (id === undefined) break;
      gave.add(out.length);
      ids.push(id); out.push(id);
    }
    return ids;
  };
  const fresh = prompt.slice(reused), began = performance.now(), lead = given(prompt.length);
  let read: Forward;
  if (lead.length) {
    // The opening of a form is read with the end of the question, so the first thing the model is asked is what to write.
    const end = Math.min(fresh.length, SHORT), rest = fresh.slice(0, -end), last = [...fresh.slice(-end), ...lead];
    if (rest.length) await prefill(a, f, s, rest, experts, o.chunk ?? 64, onStep, undefined, o.pace);
    const since = performance.now();
    read = await (o.together ? o.together.forward(s, last, experts) : forward(a, f, s, last, experts));
    await onStep?.({ index: prompt.length - end, token: prompt.at(-1)!, routes: read.routes.slice(0, end), prefill: true, ms: performance.now() - since });
    for (const [k, token] of lead.entries()) await onStep?.({ index: prompt.length + k, token, routes: [read.routes[end + k]], prefill: false, ms: 0, place: [k, lead.length], wasted: [], given: true });
  } else if (o.together && fresh.length <= Math.min(SHORT, o.chunk ?? SHORT)) {
    read = await o.together.forward(s, fresh, experts);
    await onStep?.({ index: reused, token: prompt.at(-1)!, routes: read.routes, prefill: true, ms: performance.now() - began });
  } else read = (await prefill(a, f, s, fresh, experts, o.chunk ?? 64, onStep, undefined, o.pace))!;
  let next = draw(read.logits, s.pos);
  while (next !== undefined && !f.c.eos.includes(next)) {
    const t0 = performance.now(), at = s.pos, first = out.length - 1, form = given(), sure = 1 + form.length, left = Math.min(o.maxNew - out.length, s.room - at - sure);
    // In a form some of the guess stands between two fields. The model isn't asked about that, only about what comes before and after.
    const cut = pen && o.ahead && left > 0 ? pen.guess(Math.min(left, GIVEN)) : [];
    const guesses = pen ? cut.map((g) => g.id) : ahead.guess([...s.tokens, next], left), said = [next, ...form, ...guesses];
    const asked = pen ? said.map((_, k) => k).filter((k) => k >= sure - 1 && cut[k - sure + 1]?.asked !== false) : true;
    const r = await (o.together ? o.together.forward(s, said, experts, asked) : forward(a, f, s, said, experts, asked));
    // Every word is drawn from the numbers it would have been drawn from alone, so the first wrong guess is where it goes on.
    let n = sure;
    while ((next = draw(r.after[n - 1], at + n)) !== undefined && n < said.length && next === said[n] && !f.c.eos.includes(next)) n++;
    s.truncate(at + n);
    ahead.learn(guesses.length, n - sure);
    const ms = performance.now() - t0;
    for (let k = 0; k < n; k++) await onStep?.({ index: prompt.length + first + k, token: said[k], routes: [r.routes[k]], prefill: false, ms: k ? 0 : ms, place: [k, n], wasted: k ? [] : r.routes.slice(n), ...(gave.has(first + k) && { given: true }) });
  }
  return { tokens: out, fingerprint: fp.digest('hex'), session: s, reused, ahead: ahead.tally };
}

/** The OLMoE chat format: the end token, then user and assistant turns. */
export function chatPrompt(messages: ChatMsg[], bos = '|||IP_ADDRESS|||'): string {
  let s = bos;
  for (const m of messages) s += m.role === 'assistant' ? `<|assistant|>\n${m.content}${bos}\n` : `<|${m.role}|>\n${m.content}\n`;
  return `${s}<|assistant|>\n`;
}

export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

/**
 * A conversation as the tokens this model expects, up to where its next answer starts. For the ChatML models the marks
 * go in by themselves, so a message that spells one out stays plain words, and thinking is off: an empty thought is
 * already there, the way the model's own template writes it.
 */
export function chatIds(tok: Pick<Tokenizer, 'encode' | 'encodeText'>, c: MoeConfig, messages: ChatMsg[]): number[] {
  if (c.chat !== 'chatml') return tok.encode(chatPrompt(messages));
  const [start, end, think, thought] = ['<|im_start|>', '<|im_end|>', '<think>', '</think>'].map((m) => tok.encode(m)), line = tok.encodeText('\n'), gap = tok.encodeText('\n\n');
  return [
    ...messages.flatMap((m) => [...start, ...tok.encodeText(`${m.role}\n${m.content}`), ...end, ...line]),
    ...start, ...tok.encodeText('assistant\n'), ...think, ...gap, ...thought, ...gap,
  ];
}
