// A real mixture-of-experts transformer (attention with q/k norms and rotary positions, a softmax router picking a few
// SwiGLU experts in every layer: the layout of OLMoE and of Qwen3 MoE), split the Quorum way. The floor keeps the embeddings,
// attention, router and output head; every routed expert is a seat that can live on another machine.
//
// The numbers follow arena.ts: integer dot products, fixed-order float64 everywhere else, so the floor gets the same
// bits whether an expert ran here or on a holder's machine.
import { createHash } from 'node:crypto';
import { Ahead } from '../ahead.ts';
import { Arena, matmul, quantBatch, quantMatrixBf16, type QBatch, type QMatrix } from './arena.ts';
import { Past, Rows } from './past.ts';
import { pool, type TensorSource } from './source.ts';
import type { Tokenizer } from './tokenizer.ts';
import { silu } from '../model/exp.ts';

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
  maxCtx: number;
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
  chat: 'chatml',
};

export const seatCount = (c: MoeConfig) => c.layers * c.experts;
export const seatOf = (c: MoeConfig, layer: number, expert: number) => layer * c.experts + expert;
export const placeOf = (c: MoeConfig, seat: number) => ({ layer: Math.floor(seat / c.experts), expert: seat % c.experts });
export const expertBytes = (c: MoeConfig) => 3 * c.inter * c.hidden;
const kvDim = (c: MoeConfig) => (c.kvHeads ?? c.heads) * c.headDim;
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
  const g = matmul(a, e.gate, x);
  const u = matmul(a, e.up, x);
  const h: Float64Array[] = [];
  for (let k = 0; k < x.t; k++) {
    const row = new Float64Array(c.inter);
    const o = k * c.inter;
    for (let i = 0; i < c.inter; i++) row[i] = silu(g[o + i]) * u[o + i];
    h.push(row);
  }
  return Float32Array.from(matmul(a, e.down, quantBatch(h, c.inter)));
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

function rms(x: Float64Array, w: Float64Array, eps: number): Float64Array {
  let ss = 0;
  for (let i = 0; i < x.length; i++) ss += x[i] * x[i];
  const k = 1 / Math.sqrt(ss / x.length + eps);
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = w[i] * (x[i] * k);
  return y;
}

/** The q or k of one position, normed the way the model does it: all heads together, or each on its own. */
function headNorm(x: Float64Array, w: Float64Array, c: MoeConfig): Float64Array {
  if (!c.normPerHead) return rms(x, w, c.eps);
  const y = new Float64Array(x.length), n = c.headDim;
  for (let o = 0; o < x.length; o += n) y.set(rms(x.subarray(o, o + n), w, c.eps), o);
  return y;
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
  readonly past: Past;
  /** `gone`: seats nobody is sitting in, one entry a seat. The gate chooses among the others. */
  constructor(readonly c: MoeConfig, readonly gone?: Uint8Array) {
    if (gone && gone.length !== seatCount(c)) throw new Error(`${gone.length} entries for ${seatCount(c)} seats`);
    this.past = new Past(c);
  }

  /** Keep the first n positions. Each position depends only on the ones before it, so they stay exact. */
  truncate(n: number) {
    if (n < 0 || n > this.pos) throw new Error(`cannot keep ${n} of ${this.pos} positions`);
    this.pos = n;
    this.tokens.length = n;
  }

  /** A new session that starts with a copy of this one's first n positions. */
  copy(n = this.pos): Session {
    if (n > this.pos) throw new Error(`cannot copy ${n} of ${this.pos} positions`);
    const s = new Session(this.c, this.gone);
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
/** `after`: what the model wants after each token, when that was asked for. */
export type Forward = { logits: Float64Array; routes: Route[][]; after: Float64Array[] };

function route(f: FloorW, x: Float64Array, layer: number, gone?: Uint8Array): Route {
  const c = f.c, logits = f.routers.times(layer, x), here = [...Array(c.experts).keys()].filter((e) => !gone?.[seatOf(c, layer, e)]);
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

/**
 * Run `tokens` (the next positions of the session) through the model. Returns the logits of the last token and,
 * for every token, the seats each layer called. With `each`, the logits after every token too.
 */
export async function forward(a: Arena, f: FloorW, s: Session, tokens: number[], experts: ExpertCall, each = false): Promise<Forward> {
  const c = f.c;
  const t = tokens.length;
  if (s.pos + t > c.maxCtx) throw new Error(`context is full (${c.maxCtx} tokens)`);
  const hk = c.heads * c.headDim, kv = kvDim(c);
  const x: Float64Array[] = tokens.map((tok) => {
    const row = a.i8(f.embed.ptr + tok * c.hidden, c.hidden);
    const sc = f.embed.scale[tok];
    return Float64Array.from(row, (v) => v * sc);
  });
  const routes: Route[][] = tokens.map(() => []);
  const inv = 1 / Math.sqrt(c.headDim);
  const angles = tokens.map((_, i) => ({ cos: f.invFreq.map((w) => Math.cos((s.pos + i) * w)), sin: f.invFreq.map((w) => Math.sin((s.pos + i) * w)) }));

  for (let l = 0; l < c.layers; l++) {
    const w = f.layers[l];
    const xb = quantBatch(x.map((v) => rms(v, w.inNorm, c.eps)), c.hidden);
    const q = matmul(a, w.q, xb), k = matmul(a, w.k, xb), v = matmul(a, w.v, xb);
    const attn: Float64Array[] = [];
    for (let i = 0; i < t; i++) {
      const pos = s.pos + i;
      const qi = headNorm(q.subarray(i * hk, (i + 1) * hk), w.qNorm, c);
      const ki = headNorm(k.subarray(i * kv, (i + 1) * kv), w.kNorm, c);
      turn(qi, c.headDim, angles[i].cos, angles[i].sin);
      turn(ki, c.headDim, angles[i].cos, angles[i].sin);
      s.past.put(l, pos, ki, v.subarray(i * kv, (i + 1) * kv));
      attn.push(s.past.attend(l, qi, pos + 1, inv));
    }
    const proj = matmul(a, w.o, quantBatch(attn, hk));
    for (let i = 0; i < t; i++) for (let d = 0; d < c.hidden; d++) x[i][d] += proj[i * c.hidden + d];

    const xn = x.map((v) => rms(v, w.postNorm, c.eps));
    const jobs: ExpertJob[] = [];
    const rs = xn.map((v, i) => {
      const r = route(f, v, l, s.gone);
      routes[i].push(r);
      for (const seat of r.seats) jobs.push({ seat, tok: i });
      return r;
    });
    const outs = await experts(l, quantBatch(xn, c.hidden), jobs);
    if (outs.length !== jobs.length) throw new Error(`layer ${l}: asked for ${jobs.length} expert answers, got ${outs.length}`);
    let j = 0;
    for (let i = 0; i < t; i++) {
      const y = new Float64Array(c.hidden);
      for (let k2 = 0; k2 < rs[i].seats.length; k2++, j++) {
        const o = outs[j];
        if (o.length !== c.hidden) throw new Error(`layer ${l}: an expert answer has the wrong size`);
        const wgt = rs[i].weights[k2];
        for (let d = 0; d < c.hidden; d++) y[d] += wgt * o[d];
      }
      for (let d = 0; d < c.hidden; d++) x[i][d] += y[d];
    }
  }
  s.pos += t;
  s.tokens.push(...tokens);
  const ends = each ? x : [x[t - 1]], all = matmul(a, f.head, quantBatch(ends.map((v) => rms(v, f.norm, c.eps)), c.hidden)), n = all.length / ends.length;
  const after = ends.map((_, i) => all.slice(i * n, (i + 1) * n));
  return { logits: after.at(-1)!, routes, after: each ? after : [] };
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

/** Temperature and nucleus sampling over the top 64 tokens; temperature 0 is greedy. Lower id wins a tie. */
export function sample(logits: Float64Array, temperature: number, topP: number, rand: () => number): number {
  const ids = topIds(logits, 64);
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

/** `ahead`: words tried in one pass at most when the conversation repeats itself (src/ahead.ts). The answer and its fingerprint are the same without it. */
export type GenOptions = { maxNew: number; temperature: number; topP: number; seed: string; chunk?: number; ahead?: number };
/** `place`: which word of its pass this is, of how many. The first carries the pass's time and what its wrong guesses called. */
export type GenStep = { index: number; token: number; routes: Route[][]; prefill: boolean; ms: number; place?: [number, number]; wasted?: Route[][] };
export type GenResult = { tokens: number[]; fingerprint: string; session: Session; reused: number; ahead: Ahead['tally'] };

/** Read `tokens` into the session in chunks. Chunks never change bits: every position depends only on earlier ones. */
export async function prefill(a: Arena, f: FloorW, s: Session, tokens: number[], experts: ExpertCall, chunk = 64, onStep?: (s: GenStep) => void | Promise<void>) {
  let r: Forward | null = null;
  for (let i = 0; i < tokens.length; i += chunk) {
    const t0 = performance.now();
    const part = tokens.slice(i, i + chunk);
    const at = s.pos;
    r = await forward(a, f, s, part, experts);
    await onStep?.({ index: at, token: part[part.length - 1], routes: r.routes, prefill: true, ms: performance.now() - t0 });
  }
  return r;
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
  const ahead = new Ahead(o.ahead ?? 0);
  /** The next word, or nothing when the answer is as long as it may be after `read` positions. */
  const draw = (logits: Float64Array, read: number) => {
    if (out.length >= o.maxNew || read >= f.c.maxCtx) return undefined;
    fp.update(new Uint8Array(logits.buffer, logits.byteOffset, logits.byteLength));
    out.push(sample(logits, o.temperature, o.topP, rand));
    return out.at(-1)!;
  };
  let next = draw((await prefill(a, f, s, prompt.slice(reused), experts, o.chunk ?? 64, onStep))!.logits, s.pos);
  while (next !== undefined && !f.c.eos.includes(next)) {
    const t0 = performance.now(), at = s.pos, first = out.length - 1;
    const guesses = ahead.guess([...s.tokens, next], Math.min(o.maxNew - out.length, f.c.maxCtx - at - 1)), said = [next, ...guesses];
    const r = await forward(a, f, s, said, experts, true);
    // Every word is drawn from the numbers it would have been drawn from alone, so the first wrong guess is where it goes on.
    let n = 1;
    while ((next = draw(r.after[n - 1], at + n)) !== undefined && n <= guesses.length && next === said[n] && !f.c.eos.includes(next)) n++;
    s.truncate(at + n);
    ahead.learn(guesses.length, n - 1);
    const ms = performance.now() - t0;
    for (let k = 0; k < n; k++) await onStep?.({ index: prompt.length + first + k, token: said[k], routes: [r.routes[k]], prefill: false, ms: k ? 0 : ms, place: [k, n], wasted: k ? [] : r.routes.slice(n) });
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
