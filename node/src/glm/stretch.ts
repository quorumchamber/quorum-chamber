// The floor's part of a layer as a few long stretches of work instead of many short ones. Each stretch is one job of
// native.c that all threads share: a product and the one next to it, or everything a head has to do. What lies between two
// products, evening out, rounding, turning, happens in C too. The numbers are those of floor.ts, bit for bit, and floor.ts
// is what runs wherever there is no kernel compiled for the chip.
import type { Past, Share } from '../real/past.ts';
import { BLOCK, TOGETHER } from './q4.ts';

/** The threads that do it (src/glm/floor-threads.ts): how many, how they are given a job, and where a view lies for one. */
export type Crew = { readonly size: number; readonly job?: Share; at(view: ArrayBufferView): number };
/** A packed matrix in the memory all threads read: where each packing lies, and its size. */
export type Lies = { on: Crew; at: number[]; rows: number; cols: number };
/** Weights to even a vector out with, as C reads them. */
export type Even = Float64Array;

/** Words taken through a layer at once. More are taken in turns: they only look back, so nothing changes. */
export const MOST = 64;
/** Multiplications a piece of a product is worth going back to the counter for. */
const PIECE = 2 ** 17;
const NUMBERS = 11, PRODUCTS = 512;

/** Vectors laid out for a product: their integers, what is taken off again, their scales. */
type Laid = { q: number; fix: number; scales: number; n: number; t: number };

/** Memory for one stretch after another. Nothing in it outlives the call that filled it. */
export class Stretch {
  private readonly places = new Map<string, { bytes: number; view: Uint8Array; at: number }>();
  private readonly table: { v: Float64Array; at: number };
  private readonly asks: { v: Float64Array; at: number };
  private angles: Float64Array = new Float64Array(0);
  private static readonly of = new WeakMap<Crew, Stretch>();

  private constructor(private readonly on: Crew) {
    this.table = this.numbers('table', NUMBERS * PRODUCTS);
    this.asks = this.numbers('asks', 16);
  }
  static on(threads: Crew) {
    let s = this.of.get(threads);
    if (!s) this.of.set(threads, (s = new Stretch(threads)));
    return s;
  }

  /** `bytes` under this name, the same ones as last time where they are enough. */
  private room(name: string, bytes: number) {
    let p = this.places.get(name);
    if (!p || p.bytes < bytes) { const view = new Uint8Array(new SharedArrayBuffer(Math.ceil(bytes / 64) * 64)); this.places.set(name, (p = { bytes: view.length, view, at: this.on.at(view) })); }
    return p;
  }
  private numbers(name: string, n: number) { const { view, at } = this.room(name, n * 8); return { v: new Float64Array(view.buffer, 0, n), at }; }

  /** Vectors one after the other in C's reach. */
  private flat(name: string, xs: Float64Array[]) {
    const n = xs[0].length, f = this.numbers(name, xs.length * n);
    xs.forEach((x, i) => f.v.set(x, i * n));
    return f;
  }
  private lane(name: string, n: number, t: number): Laid {
    if (n % BLOCK) throw new Error(`a product in C takes whole blocks of ${BLOCK}, not ${n} values`);
    const ints = Math.ceil((t * n * 2) / 64) * 64, fixes = Math.ceil(t / TOGETHER) * TOGETHER * (n / BLOCK) * 8, { at } = this.room(`laid ${name}`, ints + fixes + t * 8);
    return { q: at, fix: at + ints, scales: at + ints + fixes, n, t };
  }
  /** `t` vectors of `n` values, `apart` from each other, evened out when there are weights, and laid out. `stay` is where the evened ones are kept. */
  private lay(name: string, x: number, apart: number, n: number, t: number, w?: Even, eps = 0, stay = 0): Laid {
    const l = this.lane(name, n, t);
    this.on.job!(11, [x, apart, n, w ? this.on.at(w) : 0, eps, stay, l.q, l.fix, l.scales, t], t, t * n * 8);
    return l;
  }

  /** Several products at once, their answers [vector][row] under their names. */
  private times(all: { m: Lies; x: Laid; out: string }[]): { v: Float64Array; at: number }[] {
    const outs = all.map(({ m, x, out }) => this.numbers(out, m.rows * x.t)), work = all.reduce((a, { m, x }) => a + m.rows * m.cols * m.at.length * x.t, 0), each = Math.max(PIECE, work / (this.on.size * 6)), { v, at } = this.table;
    let k = 0, first = 0;
    all.forEach(({ m, x }, i) => {
      if (m.cols !== x.n) throw new Error(`this matrix takes ${m.cols} values, got ${x.n}`);
      for (let a = 0; a < x.t; a += TOGETHER, k++) {
        const t = Math.min(TOGETHER, x.t - a), step = Math.ceil(m.rows / Math.min(m.rows, Math.ceil((m.rows * m.cols * m.at.length * t) / each)));
        v.set([first, m.rows, m.cols, x.q + a * x.n * 2, x.fix + a * (x.n / BLOCK) * 8, t, x.scales + a * 8, outs[i].at + a * m.rows * 8, m.at[0], m.at[1] ?? 0, step], k * NUMBERS);
        first += Math.ceil(m.rows / step);
      }
    });
    this.on.job!(10, [at, k], first, work);
    return outs;
  }

  /** The cosines and sines of the words' places, `rope` numbers a word. The same in every layer, so they are worked out once. */
  private turns(upTo: number, rope: number, theta: number) {
    const have = this.angles.length / rope;
    if (upTo > have) {
      const more = new Float64Array(new SharedArrayBuffer(Math.max(256, upTo, have * 2) * rope * 8));
      more.set(this.angles);
      for (let p = have; p < more.length / rope; p++) for (let i = 0; i < rope / 2; i++) { const angle = p / theta ** ((2 * i) / rope); more[p * rope + i] = Math.cos(angle); more[p * rope + rope / 2 + i] = Math.sin(angle); }
      this.angles = more;
    }
    return this.angles;
  }

  /** What the words find looking back, added to them; `first` is the first one's place. */
  attend(a: { qa: Lies; qn: Even; qb: Lies; ka: Lies; kn: Even; kb: Lies; o: Lies }, s: { hidden: number; heads: number; nope: number; rope: number; value: number; kvRank: number; qRank: number; theta: number; eps: number }, before: Even, inner: number, xs: Float64Array[], past: Past, first: number): Float64Array[] {
    const { hidden, heads, nope, rope, value, kvRank, qRank } = s, t = xs.length, n = nope + rope;
    if (first + t > past.c.maxCtx) throw new Error(`there is room for ${past.c.maxCtx} words`);
    const seen = this.lay('seen', this.flat('x', xs).at, hidden, hidden, t, before, s.eps);
    const [short, tails] = this.times([{ m: a.qa, x: seen, out: 'q short' }, { m: a.ka, x: seen, out: 'kv short' }]);
    const [queries, both] = this.times([
      { m: a.qb, x: this.lay('q', short.at, qRank, qRank, t, a.qn, inner), out: 'queries' },
      { m: a.kb, x: this.lay('kv', tails.at, kvRank + rope, kvRank, t, a.kn, inner), out: 'keys and values' },
    ]);
    const found = this.numbers('found', t * heads * value), { at, head, keys } = past.lies, angles = this.turns(first + t, rope, s.theta);
    this.asks.v.set([queries.at, both.at, tails.at + kvRank * 8, kvRank + rope, this.on.at(angles) + first * rope * 8, at, head, keys, nope, rope, value, heads, t, first, 1 / Math.sqrt(n), found.at]);
    this.on.job!(12, [this.asks.at], heads, heads * t * (n + value) * (first + t + 8));
    const [y] = this.times([{ m: a.o, x: this.lay('told', found.at, heads * value, heads * value, t), out: 'y' }]);
    return xs.map((x, i) => { const out = new Float64Array(hidden), o = i * hidden; for (let d = 0; d < hidden; d++) out[d] = x[d] + y.v[o + d]; return out; });
  }

  /** The words evened out as the experts see them, and how much the gate wants each expert before the squeeze. */
  gate(xs: Float64Array[], after: Even, eps: number, w: Float32Array, rows: number): { shown: Float64Array; score: Float64Array }[] {
    const t = xs.length, n = xs[0].length, stay = this.numbers('shown', t * n), score = this.numbers('score', t * rows);
    this.lay('x', this.flat('x', xs).at, n, n, t, after, eps, stay.at);
    this.on.job!(13, [stay.at, n, this.on.at(w), rows, score.at], t, t * n * rows);
    return xs.map((_, i) => ({ shown: stay.v.slice(i * n, (i + 1) * n), score: score.v.slice(i * rows, (i + 1) * rows) }));
  }

  /** An expert of the floor's own. */
  expert({ g, u, d }: { g: Lies; u: Lies; d: Lies }, shown: Float64Array[]): Float64Array[] {
    const t = shown.length, x = this.lay('sent', this.flat('x', shown).at, g.cols, g.cols, t);
    const [gate, up] = this.times([{ m: g, x, out: 'gate' }, { m: u, x, out: 'up' }]), mid = this.lane('mid', g.rows, t);
    this.on.job!(14, [gate.at, up.at, g.rows, mid.q, mid.fix, mid.scales, t], t, t * g.rows * 32);
    const [y] = this.times([{ m: d, x: mid, out: 'y' }]);
    return shown.map((_, i) => y.v.slice(i * d.rows, (i + 1) * d.rows));
  }

  /** Several parts of one matrix, each for the same vectors: the output head. */
  rows(parts: Lies[], xs: Float64Array[]): Float64Array[] {
    const x = this.lay('seen', this.flat('x', xs).at, parts[0].cols, parts[0].cols, xs.length), outs = this.times(parts.map((m, i) => ({ m, x, out: `part ${i}` }))), all = parts.reduce((a, m) => a + m.rows, 0);
    return xs.map((_, k) => { const y = new Float64Array(all); let at = 0; parts.forEach((m, i) => { y.set(outs[i].v.subarray(k * m.rows, (k + 1) * m.rows), at); at += m.rows; }); return y; });
  }
}
