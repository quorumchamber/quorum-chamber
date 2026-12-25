// The floor's half of GLM-5.2: attention, the gates, the shared expert, and the two ends that turn words into vectors and
// back. The 19,200 experts are the other half, and those are seats.
//
// Follows the published implementation (GlmMoeDsa in transformers), and test/glm-floor.test.ts holds it to that code's own
// numbers. GLM-5.2's sparse attention keeps the best 2,048 earlier tokens for each token, so up to 2,048 tokens it keeps all
// of them and is the plain attention written here. Longer conversations need the model's indexer, which this leaves out.
import { Past, type PastShape } from '../real/past.ts';
import type { Checkpoint } from './checkpoint.ts';
import type { ExpertShape } from './q4.ts';
import { MOST, Stretch, type Lies } from './stretch.ts';

export const GLM_FLOOR = {
  hidden: 6144, heads: 64, qRank: 2048, kvRank: 512, nope: 192, rope: 64, value: 256, theta: 8e6, eps: 1e-5, wide: 12288,
  inter: 2048, experts: 256, called: 8, scale: 2.5, layers: 78, dense: 3, vocab: 154880, window: 2048,
};
/** Layers walked more than once: how many come before them, how many they are, how often, and how many of its own words a later lap sees. */
export type Loop = { before: number; layers: number; laps: number; window: number };
/** `innerEps` is for the two norms inside attention, where GLM-5.2 keeps the library's own. */
export type FloorShape = typeof GLM_FLOOR & { innerEps?: number; loop?: Loop };
/** GLM-5.4 has every size of GLM-5.2 and walks its middle twice. */
export const GLM54_FLOOR: FloorShape = { ...GLM_FLOOR, innerEps: 1e-5, loop: { before: 26, layers: 28, laps: 2, window: 128 } };

/** GLM-4.7-Flash: the same architecture at a size people can hold between them. It has no sparse attention, so what it reads is limited by memory only. */
export const FLASH_FLOOR: FloorShape = {
  hidden: 2048, heads: 20, qRank: 768, kvRank: 512, nope: 192, rope: 64, value: 256, theta: 1e6, eps: 1e-5, wide: 10240,
  inter: 1536, experts: 64, called: 4, scale: 1.8, layers: 47, dense: 1, vocab: 154880, window: 8192,
};
/** The size of this model's experts, and where they are in its files. */
export const expertOf = (s: FloorShape): ExpertShape => ({ hidden: s.hidden, inter: s.inter, first: s.dense, per: s.experts, layers: s.layers - s.dense });

/** One stop on a token's way. Each keeps a memory of its own. `first` is where the same layer was on the first lap; a lap opens and closes. */
export type Stop = { layer: number; first?: number; opens?: boolean; closes?: number };
export function way({ layers, loop }: FloorShape): Stop[] {
  const one = (layer: number): Stop => ({ layer });
  if (!loop) return Array.from({ length: layers }, (_, l) => one(l));
  const stops = Array.from({ length: loop.before }, (_, l) => one(l));
  for (let lap = 0; lap < loop.laps; lap++) for (let k = 0; k < loop.layers; k++) {
    const layer = loop.before + k;
    stops.push({ layer, first: lap ? layer : undefined, opens: k === 0, closes: k === loop.layers - 1 ? lap : undefined });
  }
  for (let l = loop.before + loop.layers; l < layers; l++) stops.push(one(l));
  return stops;
}

export type Source = Pick<Checkpoint, 'vector' | 'rows'>;
/** A matrix the floor can multiply by, however its weights are kept. `many` gives what `times` would for each, reading the weights fewer times. `lies` is where a job in C finds it. */
export type Mat = { times(x: Float64Array): Float64Array; many?(xs: Float64Array[]): Float64Array[]; lies?: Lies };
export const each = (m: Mat, xs: Float64Array[]) => (m.many ? m.many(xs) : xs.map((x) => m.times(x)));
/** Rows `a` to `b` of a named matrix, or all of them. */
export type Mats = (name: string, rows: number, cols: number, a?: number, b?: number) => Promise<Mat>;
type Mlp = { g: Mat; u: Mat; d: Mat };
/** What one layer keeps of the tokens so far: a key and a value each, 131 kB a token in GLM-5.2. Tokens after `count` are forgotten. */
export type Reading = { count: number; room: number; past: { look(position: number, key: Float64Array, value: Float64Array, query: Float64Array, count: number, inv: number, over?: { first: unknown; from: number }): Float64Array; copy(from: unknown, count: number): void; close?(): void } };
/** Threads that can keep a conversation between them (src/glm/floor-threads.ts). */
export type Keepers = { keep(shape: PastShape, twice?: boolean): Reading['past'] };
/** Room for `longest` tokens. It is taken up as they come. Kept by `on` when given, and then it has to be closed. */
export function reading(s: FloorShape, longest: number, on?: Keepers): Reading {
  const shape = { layers: 1, heads: s.heads, headDim: s.nope + s.rope, valueDim: s.value, maxCtx: longest };
  return { count: 0, room: longest, past: on ? on.keep(shape, !!s.loop) : new Past(shape) as Reading['past'] };
}
/**
 * The first `count` tokens of `from` again, with room for `longest`, so two conversations can go on from one start. With
 * `last` nobody needs `from` afterwards: its memory is used as it is where it is large enough, and let go of where not.
 */
export function goOn(s: FloorShape, from: Reading | undefined, longest: number, on?: Keepers, count = from?.count ?? 0, last = false): Reading {
  if (from && last && from.room >= longest) { from.count = count; return from; }
  const r = reading(s, longest, on);
  if (from) { r.past.copy(from.past, count); r.count = count; if (last) from.past.close?.(); }
  return r;
}
/** Which experts one token calls, and how much each answer counts. */
export type Picks = Map<number, number>;

const INNER_EPS = 1e-6; // the two norms inside attention keep the library's default, not the config's

/** One matrix times one vector, summed in float64. */
export function product(w: Float32Array, rows: number, cols: number, x: Float64Array): Float64Array {
  const out = new Float64Array(rows), four = cols - (cols % 4);
  for (let r = 0, o = 0; r < rows; r++, o += cols) {
    let a = 0, b = 0, c = 0, d = 0, i = 0;
    for (; i < four; i += 4) { a += w[o + i] * x[i]; b += w[o + i + 1] * x[i + 1]; c += w[o + i + 2] * x[i + 2]; d += w[o + i + 3] * x[i + 3]; }
    for (; i < cols; i++) a += w[o + i] * x[i];
    out[r] = a + b + c + d;
  }
  return out;
}

/** Weights kept exactly as they were published, four bytes each. */
export const asPublished = (from: Source): Mats => async (name, rows, cols, a = 0, b = rows) => {
  const w = await from.rows(name, a, b, rows, cols);
  return { times: (x) => product(w, b - a, cols, x) };
};

export function rmsNorm(x: Float64Array, w: Float32Array, eps: number): Float64Array {
  let s = 0;
  for (const v of x) s += v * v;
  const k = 1 / Math.sqrt(s / x.length + eps), out = new Float64Array(x.length);
  for (let i = 0; i < out.length; i++) out[i] = x[i] * k * w[i];
  return out;
}

function mlp({ g, u, d }: Mlp, xs: Float64Array[]): Float64Array[] {
  const b = each(u, xs);
  return each(d, each(g, xs).map((a, k) => {
    const up = b[k], out = new Float64Array(a.length);
    for (let i = 0; i < out.length; i++) out[i] = (a[i] / (1 + Math.exp(-a[i]))) * up[i];
    return out;
  }));
}

/** How far a token's position turns each pair of neighbours: the cosines, then the sines. */
function angles(position: number, n: number, theta: number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n / 2; i++) { const angle = position / theta ** ((2 * i) / n); out[i] = Math.cos(angle); out[n / 2 + i] = Math.sin(angle); }
  return out;
}
/** Turn pairs of neighbours by the token's position. The result keeps the published order: firsts, then seconds. */
function turn(v: Float64Array, at: number, by: Float64Array, out: Float64Array, to: number) {
  const half = by.length / 2;
  for (let i = 0; i < half; i++) {
    const cos = by[i], sin = by[half + i], a = v[at + 2 * i], b = v[at + 2 * i + 1];
    out[to + i] = a * cos - b * sin;
    out[to + half + i] = b * cos + a * sin;
  }
}

const sum = (x: Float64Array, y: Float64Array) => { const out = new Float64Array(x.length); for (let i = 0; i < out.length; i++) out[i] = x[i] + y[i]; return out; };

/** What a stretch of work in C needs of a layer, when all of it lies in one crew's memory. */
type InC = { on: Stretch; a: Parameters<Stretch['attend']>[0]; own: Parameters<Stretch['expert']>[0]; before: Float64Array; after: Float64Array; w: Float32Array | null };

type Attention = { qa: Mat; qn: Float32Array; qb: Mat; ka: Mat; kn: Float32Array; kb: Mat; o: Mat };

export class FloorLayer {
  private constructor(
    readonly layer: number, readonly s: FloorShape, private readonly before: Float32Array, private readonly after: Float32Array,
    private readonly a: Attention, private readonly own: Mlp, private readonly gate: { w: Mat; rows: Float32Array; bias: Float32Array } | null,
  ) {
    const { qa, qb, ka, kb, o, qn, kn } = a, { g, u, d } = own, all = [qa, qb, ka, kb, o, g, u, d].map((m) => m.lies), on = all[0]?.on;
    if (!on || all.some((l) => l?.on !== on)) return;
    const [la, lb, lka, lkb, lo, lg, lu, ld] = all as Lies[], shared = (w: Float32Array) => { const v = new Float64Array(new SharedArrayBuffer(w.length * 8)); v.set(w); return v; };
    this.c = { on: Stretch.on(on), a: { qa: la, qb: lb, ka: lka, kb: lkb, o: lo, qn: shared(qn), kn: shared(kn) }, own: { g: lg, u: lu, d: ld }, before: shared(before), after: shared(after), w: gate?.rows ?? null };
  }
  private readonly c?: InC;

  /**
   * Everything of one layer except its experts: 409 MB of GLM-5.2's published weights. The gate is always kept as published:
   * it is small, and one wrong pick costs more than every other matrix being a little off.
   */
  static async read(from: Source, layer: number, s: FloorShape = GLM_FLOOR, mats: Mats = asPublished(from)): Promise<FloorLayer> {
    const at = (n: string) => `model.layers.${layer}.${n}.weight`, q = s.nope + s.rope, sparse = layer >= s.dense;
    const own = sparse ? 'mlp.shared_experts' : 'mlp', inter = sparse ? s.inter : s.wide;
    const [before, after, qa, qn, qb, ka, kn, kb, o, g, u, d, w, bias] = await Promise.all([
      from.vector(at('input_layernorm'), s.hidden), from.vector(at('post_attention_layernorm'), s.hidden),
      mats(at('self_attn.q_a_proj'), s.qRank, s.hidden), from.vector(at('self_attn.q_a_layernorm'), s.qRank), mats(at('self_attn.q_b_proj'), s.heads * q, s.qRank),
      mats(at('self_attn.kv_a_proj_with_mqa'), s.kvRank + s.rope, s.hidden), from.vector(at('self_attn.kv_a_layernorm'), s.kvRank), mats(at('self_attn.kv_b_proj'), s.heads * (s.nope + s.value), s.kvRank),
      mats(at('self_attn.o_proj'), s.hidden, s.heads * s.value),
      mats(at(`${own}.gate_proj`), inter, s.hidden), mats(at(`${own}.up_proj`), inter, s.hidden), mats(at(`${own}.down_proj`), s.hidden, inter),
      sparse ? from.rows(at('mlp.gate'), 0, s.experts, s.experts, s.hidden) : null, sparse ? from.vector(`model.layers.${layer}.mlp.gate.e_score_correction_bias`, s.experts) : null,
    ]);
    return new FloorLayer(layer, s, before, after, { qa, qn, qb, ka, kn, kb, o }, { g, u, d }, w && bias ? { w: { times: (x) => product(w, s.experts, s.hidden, x) }, rows: w, bias } : null);
  }

  get seated() {
    return this.gate !== null;
  }

  /**
   * New tokens look at everything up to themselves. Adds what they find to `xs`, and their keys and values to `kept`.
   * On a later lap `first` is what this layer kept on the first one, these same tokens included: they look at all of that, and at the last few of `kept`.
   */
  attend(xs: Float64Array[], kept?: Reading, first?: Reading): Float64Array[] {
    const { heads, nope, rope, value, kvRank, theta, window, loop, innerEps = INNER_EPS } = this.s, q = nope + rope, { a } = this;
    if ((kept?.count ?? 0) + xs.length > window) throw new Error(`this floor reads ${window} tokens at most`);
    const r = kept ?? reading(this.s, xs.length);
    if (this.c && !first && r.past instanceof Past && r.past.native) {
      const { on, a, before } = this.c, found: Float64Array[] = [];
      for (let i = 0; i < xs.length; i += MOST) { const some = xs.slice(i, i + MOST); found.push(...on.attend(a, this.s, before, innerEps, some, r.past, r.count)); r.count += some.length; }
      return found;
    }
    const hs = xs.map((x) => rmsNorm(x, this.before, this.s.eps)), queries = each(a.qb, each(a.qa, hs).map((v) => rmsNorm(v, a.qn, innerEps)));
    const short = each(a.ka, hs), pairs = each(a.kb, short.map((v) => rmsNorm(v.slice(0, kvRank), a.kn, innerEps)));
    // One token after another: each looks at the ones before it.
    const found = xs.map((_, t) => {
      const position = r.count++, query = queries[t], squeezed = short[t], both = pairs[t], k = new Float64Array(heads * q), v = new Float64Array(heads * value), turned = new Float64Array(rope), asked = new Float64Array(heads * q), by = angles(position, rope, theta);
      turn(squeezed, kvRank, by, turned, 0);
      for (let i = 0; i < heads; i++) {
        const own = i * (nope + value);
        k.set(both.subarray(own, own + nope), i * q); k.set(turned, i * q + nope); v.set(both.subarray(own + nope, own + nope + value), i * value);
      }
      for (let i = 0; i < heads; i++) { asked.set(query.subarray(i * q, i * q + nope), i * q); turn(query, i * q + nope, by, asked, i * q + nope); }
      return r.past.look(position, k, v, asked, r.count, 1 / Math.sqrt(q), first && { first: first.past, from: Math.max(0, r.count - loop!.window) });
    });
    return each(a.o, found).map((y, t) => sum(xs[t], y));
  }

  /** What a token shows the layer's experts, and which of them the gate calls. Null for the first layers, which have none. */
  route(x: Float64Array): { shown: Float64Array; picks: Picks | null } {
    const shown = rmsNorm(x, this.after, this.s.eps);
    return { shown, picks: this.gate && this.pick(this.gate.w.times(shown)) };
  }
  /** The same for several tokens. */
  routes(xs: Float64Array[]): ReturnType<FloorLayer['route']>[] {
    if (!this.c?.w) return xs.map((x) => this.route(x));
    return this.c.on.gate(xs, this.c.after, this.s.eps, this.c.w, this.s.experts).map(({ shown, score }) => ({ shown, picks: this.pick(score) }));
  }

  private pick(wants: Float64Array): Picks {
    const { called, scale } = this.s, { bias } = this.gate!, score = wants.map((v) => 1 / (1 + Math.exp(-v)));
    // The most wanted first, and of two wanted alike the one with the lower number.
    const top: number[] = [], over = score.map((v, i) => v + bias[i]);
    for (let i = 0; i < over.length; i++) {
      if (top.length === called && !(over[i] > over[top[called - 1]])) continue;
      let at = Math.min(top.length, called - 1);
      for (; at > 0 && over[i] > over[top[at - 1]]; at--) top[at] = top[at - 1];
      top[at] = i;
    }
    const all = top.reduce((a, i) => a + score[i], 0);
    return new Map(top.map((i) => [i, (score[i] / all) * scale]));
  }

  /** What the floor's own expert says to these tokens. */
  share(shown: Float64Array[]): Float64Array[] { return this.c ? this.c.on.expert(this.c.own, shown) : mlp(this.own, shown); }

  /** The token leaves the layer: itself, plus the floor's own expert, plus every seat's answer by its share. */
  finish(x: Float64Array, shown: Float64Array, picks: Picks | null, answers: Map<number, ArrayLike<number>>, own = this.share([shown])[0]): Float64Array {
    const out = sum(x, own);
    for (const [expert, share] of picks ?? []) {
      const y = answers.get(expert);
      if (!y) throw new Error(`layer ${this.layer}: no answer from expert ${expert}`);
      for (let i = 0; i < out.length; i++) out[i] += share * y[i];
    }
    return out;
  }
}

/** The end of a lap: how much of what the lap did is let through, decided by the token as it came in. */
export class LapGate {
  private constructor(private readonly w: Float32Array, private readonly bias: number) {}

  static async read(from: Source, lap: number, s: FloorShape): Promise<LapGate> {
    const at = (n: string) => `loop_region_gate_1_${lap}.${n}`;
    return new LapGate(await from.rows(at('weight'), 0, 1, 1, s.hidden), (await from.vector(at('bias'), 1))[0]);
  }

  close(came: Float64Array, went: Float64Array): Float64Array {
    let square = 0, sum = 0;
    came.forEach((v, i) => { square += v * v; sum += v * this.w[i]; });
    const open = 1 / (1 + Math.exp(-(sum / Math.sqrt(square / came.length + 2 ** -23) + this.bias)));
    return went.map((v, i) => came[i] + open * (v - came[i]));
  }
}

/** The vectors a conversation starts as, one a token. */
export const embed = (from: Source, tokens: number[], s: FloorShape = GLM_FLOOR): Promise<Float64Array[]> =>
  Promise.all(tokens.map(async (t) => Float64Array.from(await from.rows('model.embed_tokens.weight', t, t + 1, s.vocab, s.hidden))));

/** The output head is read this many words at a time. */
export const HEAD_STEP = 8192;

/** A token's vector after the last layer, evened out: what the output head reads, and the guesser (src/glm/guess.ts). */
export async function thoughts(from: Source, xs: Float64Array[], s: FloorShape = GLM_FLOOR): Promise<Float64Array[]> {
  const norm = await from.vector('model.norm.weight', s.hidden);
  return xs.map((x) => rmsNorm(x, norm, s.eps));
}

/** How strongly the model wants each token of its vocabulary next, read off the last token's vector. */
export async function nextToken(from: Source, xs: Float64Array[], s: FloorShape = GLM_FLOOR, step = HEAD_STEP, mats: Mats = asPublished(from)): Promise<Float64Array[]> {
  return wanted(from, await thoughts(from, xs, s), s, step, mats);
}

/** The same, off a thought. */
export async function wanted(from: Source, hs: Float64Array[], s: FloorShape = GLM_FLOOR, step = HEAD_STEP, mats: Mats = asPublished(from)): Promise<Float64Array[]> {
  const out = hs.map(() => new Float64Array(s.vocab)), parts: Mat[] = [];
  for (let r = 0; r < s.vocab; r += step) {
    const w = await mats('lm_head.weight', s.vocab, s.hidden, r, Math.min(s.vocab, r + step));
    if (w.lies) { parts.push(w); continue; }
    each(w, hs).forEach((v, i) => out[i].set(v, r));
  }
  return parts.length ? Stretch.on(parts[0].lies!.on).rows(parts.map((p) => p.lies!), hs) : out;
}

/** The words the model wants most. */
export function chances(logits: Float64Array, count = 10): { token: number; chance: number }[] {
  let best = 0, sum = 0;
  for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
  const top = logits[best];
  for (let i = 0; i < logits.length; i++) sum += Math.exp(logits[i] - top);
  if (count === 1) return [{ token: best, chance: 1 / sum }]; // 154,880 words don't have to be put in order to find the first
  return [...logits.keys()].sort((a, b) => logits[b] - logits[a]).slice(0, count).map((token) => ({ token, chance: Math.exp(logits[token] - top) / sum }));
}
