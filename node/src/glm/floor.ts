// The floor's half of GLM-5.2: attention, the gates, the shared expert, and the two ends that turn words into vectors and
// back. The 19,200 experts are the other half, and those are seats.
//
// Follows the published implementation (GlmMoeDsa in transformers), and test/glm-floor.test.ts holds it to that code's own
// numbers. GLM-5.2's sparse attention keeps the best 2,048 earlier tokens for each token, so up to 2,048 tokens it keeps all
// of them and is the plain attention written here. A floor that is to read further takes the model's index along (seek.ts).
import type { Checkpoint } from './checkpoint.ts';
import { DeltaAttention, Tables, keepsTable, type Delta, type TableLies } from './delta.ts';
import type { ExpertShape } from './q4.ts';
import { Notes } from './notes.ts';
import { Index, best, keepsIndex, lately, opened, type IndexShape, type Picked } from './seek.ts';
import { MOST, Stretch, type Lies } from './stretch.ts';

export const GLM_FLOOR = {
  hidden: 6144, heads: 64, qRank: 2048, kvRank: 512, nope: 192, rope: 64, value: 256, theta: 8e6, eps: 1e-5, wide: 12288,
  inter: 2048, experts: 256, called: 8, scale: 2.5, layers: 78, dense: 3, vocab: 154880, window: 2048,
};
/** Layers walked more than once: how many come before them, how many they are, how often, and how many of its own words a later lap sees. */
export type Loop = { before: number; layers: number; laps: number; window: number };
/**
 * `innerEps` is for the two norms inside attention, where GLM-5.2 keeps the library's own. `delta` is Ling's: most of its layers
 * keep tables instead of words (src/glm/delta.ts), and in the others a gate decides how much of each head is let through.
 * `groups`: its gates pick this many of the experts' groups first, by the two each group is wanted for most, and then experts of those only.
 */
export type FloorShape = typeof GLM_FLOOR & { innerEps?: number; loop?: Loop; delta?: Delta; groups?: { of: number; take: number }; index?: IndexShape };
export const GLM_INDEX: IndexShape = { heads: 32, head: 128, keep: 2048, first: 2, every: 4 };
/** GLM-5.4 has every size of GLM-5.2 and walks its middle twice. */
export const GLM54_FLOOR: FloorShape = { ...GLM_FLOOR, innerEps: 1e-5, loop: { before: 26, layers: 28, laps: 2, window: 128 } };
/** GLM-5.2, or GLM-5.4, for conversations of up to this many tokens; both were made for 1,048,576. The index is only there when it has something to leave out. */
export const glmUpTo = (window: number, s: FloorShape = GLM_FLOOR): FloorShape => (window > GLM_INDEX.keep ? { ...s, window, index: GLM_INDEX } : { ...s, window });

/** GLM-4.7-Flash: the same architecture at a size people can hold between them. It has no sparse attention, so what it reads is limited by memory only. */
export const FLASH_FLOOR: FloorShape = {
  hidden: 2048, heads: 20, qRank: 768, kvRank: 512, nope: 192, rope: 64, value: 256, theta: 1e6, eps: 1e-5, wide: 10240,
  inter: 1536, experts: 64, called: 4, scale: 1.8, layers: 47, dense: 1, vocab: 154880, window: 8192,
};
/** Ling-3.0-tiny, by inclusionAI: 7.9B weights, and a conversation takes 123 KB a word in six layers and tables of one size in the other eighteen. */
export const LING_FLOOR: FloorShape = {
  hidden: 1536, heads: 16, qRank: 256, kvRank: 512, nope: 128, rope: 64, value: 128, theta: 6e6, eps: 1e-6, wide: 4608,
  inter: 512, experts: 128, called: 8, scale: 2.5, layers: 24, dense: 1, vocab: 157184, window: 32768,
  delta: { every: 4, head: 128, conv: 4, low: -5 }, groups: { of: 8, take: 4 },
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

/** The layer whose tables or index a stop keeps: its own, but on a later lap none, because there it looks where it looked on the first one. */
export const keeps = ({ layer, first }: Stop) => (first === undefined ? layer : -1);

export type Source = Pick<Checkpoint, 'vector' | 'rows'>;
/** A matrix the floor can multiply by, however its weights are kept. `many` gives what `times` would for each, reading the weights fewer times. `lies` is where a job in C finds it. */
export type Mat = { times(x: Float64Array): Float64Array; many?(xs: Float64Array[]): Float64Array[]; lies?: Lies };
export const each = (m: Mat, xs: Float64Array[]) => (m.many ? m.many(xs) : xs.map((x) => m.times(x)));
/** Rows `a` to `b` of a named matrix, or all of them. `read` is where they come from when the model has them in another shape. */
export type Mats = (name: string, rows: number, cols: number, a?: number, b?: number, read?: () => Promise<Float32Array>) => Promise<Mat>;
type Mlp = { g: Mat; u: Mat; d: Mat };
/** What one layer keeps of the tokens so far: tables in some of Ling's, notes everywhere else, 2.3 KB a token in GLM. Tokens after `count` are forgotten. */
export type Reading = { count: number; room: number; tables?: Tables; notes?: Notes; index?: Index };
/** Room for `longest` tokens. It is taken up as they come. */
export function reading(s: FloorShape, longest: number, layer = -1): Reading {
  if (layer >= 0 && keepsTable(s, layer)) return { count: 0, room: longest, tables: new Tables(s.heads, s.delta!.head, s.delta!.conv) };
  return { count: 0, room: longest, notes: new Notes({ heads: s.heads, latent: s.kvRank, rope: s.rope, maxCtx: longest }), index: keepsIndex(s, layer) ? new Index(s.index!, longest) : undefined };
}
/**
 * The first `count` tokens of `from` again, with room for `longest`, so two conversations can go on from one start. With
 * `last` nobody needs `from` afterwards: its memory is used as it is where it is large enough.
 */
export function goOn(s: FloorShape, from: Reading | undefined, longest: number, count = from?.count ?? 0, last = false, layer = -1): Reading {
  if (from && last && from.room >= longest) { from.count = count; return from; }
  const r = reading(s, longest, layer);
  if (!from) return r;
  if (r.tables) { from.tables!.back(from.count); r.tables.copy(from.tables!, count); } else r.notes!.copy(from.notes!, count);
  r.index?.keys.copy(from.index!.keys, count);
  r.count = count;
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

/** A matrix with its columns as rows. */
function around(w: Float32Array, rows: number, cols: number): Float32Array {
  const out = new Float32Array(w.length);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[c * rows + r] = w[r * cols + c];
  return out;
}

/** Weights kept exactly as they were published, four bytes each. */
export const asPublished = (from: Source): Mats => async (name, rows, cols, a = 0, b = rows, read = () => from.rows(name, a, b, rows, cols)) => {
  const w = await read();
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
type InC = { on: Stretch; a?: Parameters<Stretch['attend']>[0]; tables?: TableLies; own: Parameters<Stretch['expert']>[0]; before: Float64Array; after: Float64Array; w: Float32Array | null };

/** `open` is a row a head: how far its gate is open for a word. */
type Attention = { qa: Mat; qn: Float32Array; qb: Mat; ka: Mat; kn: Float32Array; /** A head each: its key matrix turned around, and its value matrix. */ keys: Mat[]; values: Mat[]; o: Mat; open?: Float32Array; index?: Seek<Mat> };
/** An index's weights: questions, what is kept of a word with how it is evened out, and a row a head for how much it has to say, as published. */
export type Seek<M> = { q: M; k: M; norm: Float32Array; bias: Float32Array; open: Float32Array };
/** Where the words an index picked are laid side by side to be looked at. */
const desks = new Map<string, Notes>();

export class FloorLayer {
  private constructor(
    readonly layer: number, readonly s: FloorShape, private readonly before: Float32Array, private readonly after: Float32Array,
    private readonly a: Attention | DeltaAttention, private readonly own: Mlp, private readonly gate: { w: Mat; rows: Float32Array; bias: Float32Array } | null,
  ) {
    const { g, u, d } = own, words = a instanceof DeltaAttention ? null : a, all = [g, u, d, ...(words ? [words.qa, words.qb, words.ka, words.o, ...words.keys, ...words.values, ...(words.index ? [words.index.q, words.index.k] : [])] : [])].map((m) => m.lies), on = all[0]?.on;
    if (!on || all.some((l) => l?.on !== on)) return;
    const [lg, lu, ld, la, lb, lka, lo, ...heads] = all as Lies[], shared = (w: Float32Array) => { const v = new Float64Array(new SharedArrayBuffer(w.length * 8)); v.set(w); return v; };
    this.c = { on: Stretch.on(on), a: words && heads[0].cols === s.nope && heads[s.heads].cols === s.kvRank ? { qa: la, qb: lb, ka: lka, keys: heads.slice(0, s.heads), values: heads.slice(s.heads, 2 * s.heads), index: words.index && { ...words.index, q: heads[2 * s.heads], k: heads[2 * s.heads + 1] }, o: lo, qn: shared(words.qn), kn: shared(words.kn), open: words.open } : undefined, tables: a instanceof DeltaAttention ? a.lies() : undefined, own: { g: lg, u: lu, d: ld }, before: shared(before), after: shared(after), w: gate?.rows ?? null };
  }
  private readonly c?: InC;

  /**
   * Everything of one layer except its experts: 409 MB of GLM-5.2's published weights. The gate is always kept as published:
   * it is small, and one wrong pick costs more than every other matrix being a little off.
   */
  static async read(from: Source, layer: number, s: FloorShape = GLM_FLOOR, mats: Mats = asPublished(from)): Promise<FloorLayer> {
    const at = (n: string) => `model.layers.${layer}.${n}.weight`, q = s.nope + s.rope, sparse = layer >= s.dense;
    const own = sparse ? 'mlp.shared_experts' : 'mlp', inter = sparse ? s.inter : s.wide, self = s.delta ? 'attention' : 'self_attn';
    const words = async (): Promise<Attention> => {
      const kb = at(`${self}.kv_b_proj`), line = s.nope + s.value, r = s.kvRank;
      let whole: Promise<Float32Array> | undefined;
      const head = async (h: number, a: number, b: number) => (await (whole ??= from.rows(kb, 0, s.heads * line, s.heads * line, r))).slice((h * line + a) * r, (h * line + b) * r);
      const perHead = (one: (h: number) => Promise<Mat>) => Promise.all(Array.from({ length: s.heads }, (_, h) => one(h)));
      const seek = async (): Promise<Seek<Mat> | undefined> => {
        if (!keepsIndex(s, layer)) return undefined;
        const { heads, head: n } = s.index!, of = `${self}.indexer`;
        const [q, k, norm, bias, open] = await Promise.all([mats(at(`${of}.wq_b`), heads * n, s.qRank), mats(at(`${of}.wk`), n, s.hidden), from.vector(at(`${of}.k_norm`), n), from.vector(`model.layers.${layer}.${of}.k_norm.bias`, n), from.rows(at(`${of}.weights_proj`), 0, heads, heads, s.hidden)]);
        return { q, k, norm, bias, open };
      };
      const [qa, qn, qb, ka, kn, keys, values, o, open, index] = await Promise.all([
        mats(at(`${self}.q_a_proj`), s.qRank, s.hidden), from.vector(at(`${self}.q_a_layernorm`), s.qRank), mats(at(`${self}.q_b_proj`), s.heads * q, s.qRank),
        mats(at(`${self}.kv_a_proj_with_mqa`), s.kvRank + s.rope, s.hidden), from.vector(at(`${self}.kv_a_layernorm`), s.kvRank), 
        perHead((h) => mats(`${kb}.keys`, s.heads * r, s.nope, h * r, (h + 1) * r, async () => around(await head(h, 0, s.nope), s.nope, r))),
        perHead((h) => mats(`${kb}.values`, s.heads * s.value, r, h * s.value, (h + 1) * s.value, () => head(h, s.nope, line))),
        mats(at(s.delta ? `${self}.dense` : `${self}.o_proj`), s.hidden, s.heads * s.value), s.delta ? from.rows(at(`${self}.g_proj`), 0, s.heads, s.heads, s.hidden) : undefined, seek(),
      ]);
      return { qa, qn, qb, ka, kn, keys, values, o, open, index };
    };
    const [before, after, a, g, u, d, w, bias] = await Promise.all([
      from.vector(at('input_layernorm'), s.hidden), from.vector(at('post_attention_layernorm'), s.hidden),
      keepsTable(s, layer) ? DeltaAttention.read(from, layer, s, mats) : words(),
      mats(at(`${own}.gate_proj`), inter, s.hidden), mats(at(`${own}.up_proj`), inter, s.hidden), mats(at(`${own}.down_proj`), s.hidden, inter),
      sparse ? from.rows(at('mlp.gate'), 0, s.experts, s.experts, s.hidden) : null, sparse ? from.vector(`model.layers.${layer}.mlp.gate.${s.delta ? 'expert_bias' : 'e_score_correction_bias'}`, s.experts) : null,
    ]);
    return new FloorLayer(layer, s, before, after, a, { g, u, d }, w && bias ? { w: { times: (x) => product(w, s.experts, s.hidden, x) }, rows: w, bias } : null);
  }

  get seated() {
    return this.gate !== null;
  }

  /**
   * New tokens look at everything up to themselves. Adds what they find to `xs`, and their keys and values to `kept`.
   * On a later lap `first` is what this layer kept on the first one, these same tokens included: they look at all of that, and at the last few of `kept`.
   * In a long conversation a word looks only where `picked` says: a layer with an index fills that in for the layers after it.
   * On a later lap those are places in `first`, and the last few of `kept` are looked at as before.
   */
  attend(xs: Float64Array[], kept?: Reading, first?: Reading, picked: Picked = xs.map(() => null)): Float64Array[] {
    const { heads, nope, rope, value, kvRank, theta, window, loop, index, innerEps = INNER_EPS } = this.s, q = nope + rope, { a } = this;
    if ((kept?.count ?? 0) + xs.length > window) throw new Error(`this floor reads ${window} tokens at most`);
    const r = kept ?? reading(this.s, xs.length, this.layer);
    if (a instanceof DeltaAttention) {
      r.tables!.back(r.count);
      r.count += xs.length;
      if (this.c?.tables) return this.c.on.remember(this.c.tables, this.s, this.c.before, xs, r.tables!);
      return a.attend(xs.map((x) => rmsNorm(x, this.before, this.s.eps)), r.tables!, each).map((y, t) => sum(xs[t], y));
    }
    const notes = r.notes!, seen = loop?.window ?? 0;
    if (this.c?.a) {
      const { on, a, before } = this.c as InC & { a: NonNullable<InC['a']> }, found: Float64Array[] = [];
      for (let i = 0; i < xs.length; i += MOST) {
        const some = xs.slice(i, i + MOST), far = index && { keep: index.keep, own: r.index, picked: picked.slice(i, i + MOST) };
        found.push(...on.attend(a, this.s, before, innerEps, some, notes, r.count, first?.notes, seen, far));
        far?.picked.forEach((p, k) => { picked[i + k] = p; });
        r.count += some.length;
      }
      return found;
    }
    const hs = xs.map((x) => rmsNorm(x, this.before, this.s.eps)), qs = each(a.qa, hs).map((v) => rmsNorm(v, a.qn, innerEps)), queries = each(a.qb, qs), short = each(a.ka, hs), from = r.count;
    const turns = xs.map((_, t) => angles(from + t, rope, theta)), n = kvRank + rope;
    short.forEach((v, t) => { const place = new Float64Array(rope); turn(v, kvRank, turns[t], place, 0); notes.put(from + t, rmsNorm(v.slice(0, kvRank), a.kn, innerEps), place); });
    r.count += xs.length;
    // A head's question, put to what its keys are made of instead of to the keys.
    const asked = xs.map(() => new Float32Array(heads * n)), place = new Float64Array(rope);
    for (let h = 0; h < heads; h++) {
      each(a.keys[h], queries.map((v) => v.slice(h * q, h * q + nope))).forEach((v, t) => asked[t].set(v, h * n));
      queries.forEach((v, t) => { turn(v, h * q + nope, turns[t], place, 0); asked[t].set(place, h * n + kvRank); });
    }
    if (a.index && r.index) {
      const { index: own } = r, { q: ask, k, norm, bias, open } = a.index, keep = own.c.keep, asks = each(ask, qs);
      each(k, hs).forEach((v, t) => own.put(from + t, v, norm, bias, turns[t]));
      asks.forEach((v, t) => { const count = from + t + 1; picked[t] = count > keep ? best(own.worth(own.asks(v, turns[t]), opened(product(open, own.c.heads, hs[t].length, hs[t]), own.c.heads), count), count, keep) : null; });
    }
    // Each token looks at the ones up to itself, or at those among them the index picked.
    const mixed = asked.map((v, t) => {
      const count = from + t + 1;
      if (index && count > index.keep) {
        const picks = picked[t];
        if (!picks) throw new Error('this layer looks where the index of one before it says');
        const desk = (lap: number, from: Notes, places: Int32Array) => {
          const name = `${lap} ${heads} ${kvRank} ${rope} ${index.keep}`;
          let d = desks.get(name);
          if (!d) desks.set(name, (d = new Notes({ ...notes.c, maxCtx: index.keep })));
          d.gather(from, places);
          return d;
        }, far = desk(0, first?.notes ?? notes, picks), all = picks.length;
        if (!first) return far.look(v, all, 1 / Math.sqrt(q));
        return desk(1, notes, lately(count, all)).look(v, all, 1 / Math.sqrt(q), { first: far, from: all - seen });
      }
      return notes.look(v, count, 1 / Math.sqrt(q), first && { first: first.notes!, from: Math.max(0, count - seen) });
    }), found = xs.map(() => new Float64Array(heads * value));
    for (let h = 0; h < heads; h++) each(a.values[h], mixed.map((v) => v.slice(h * kvRank, (h + 1) * kvRank))).forEach((v, t) => found[t].set(v, h * value));
    if (a.open) found.forEach((y, t) => {
      for (let i = 0, open = product(a.open!, heads, hs[t].length, hs[t]); i < heads; i++) for (let j = i * value, by = 1 / (1 + Math.exp(-open[i])); j < (i + 1) * value; j++) y[j] *= by;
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
    const { called, scale, groups } = this.s, { bias } = this.gate!, score = wants.map((v) => 1 / (1 + Math.exp(-v)));
    // The most wanted first, and of two wanted alike the one with the lower number.
    const top: number[] = [], over = score.map((v, i) => v + bias[i]);
    if (groups) {
      const n = over.length / groups.of, group = Array.from({ length: groups.of }, (_, i) => { const [a, b] = over.slice(i * n, (i + 1) * n).sort().subarray(-2); return { i, sum: a + b }; });
      for (const { i } of group.sort((a, b) => b.sum - a.sum || a.i - b.i).slice(groups.take)) over.fill(-Infinity, i * n, (i + 1) * n);
    }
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

/** The table of the vectors words start as. */
export const wordsOf = (s: FloorShape) => (s.delta ? 'model.word_embeddings.weight' : 'model.embed_tokens.weight');
/** The vectors a conversation starts as, one a token. */
export const embed = (from: Source, tokens: number[], s: FloorShape = GLM_FLOOR): Promise<Float64Array[]> =>
  Promise.all(tokens.map(async (t) => Float64Array.from(await from.rows(wordsOf(s), t, t + 1, s.vocab, s.hidden))));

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
