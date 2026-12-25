// What a conversation has read so far, as attention needs it: a key and a value per word, layer and head. It lives in
// its own WebAssembly memory, next to the kernel that reads it (past.wat), and gives the same bits as the plain loops.
import { exp } from '../model/exp.ts';
import { PAST_WASM } from './past.wasm.ts';

type Kernels = {
  mem: WebAssembly.Memory;
  score: (q: number, k: number, n: number, blocks: number, out: number) => void;
  mix: (p: number, v: number, n: number, count: number, out: number) => void;
};
let compiled: WebAssembly.Module | undefined;

/** The same two on a kernel compiled for this machine's chip (src/native.ts). */
export type PastKernel = {
  at(view: Uint8Array): number;
  score(base: number, q: number, k: number, n: number, blocks: number, out: number): void;
  mix(base: number, p: number, v: number, n: number, count: number, out: number): void;
  /** Pieces `from` to `to` of one of the floor's jobs. */
  job: Job;
};
/** One of the jobs of native.c, its kind and what it takes, and which heads or words of it. */
export type Job = (kind: number, a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, from: number, to: number) => void;
/** Has a whole job done, by this thread or shared among several (arena.ts): `pieces` heads or words, about `work` multiplications. */
export type Share = (kind: number, what: number[], pieces: number, work: number) => void;
let own: PastKernel | null = null;
/** Every conversation this thread opens from now on uses it. */
export function pastOn(kernel: PastKernel | null) { own = kernel; }

/** Where a view lies. It stays there while this thread waits for the job that reads or fills it. */
export const placeOf = (k: Pick<PastKernel, 'at'>, v: ArrayBufferView) => k.at(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
/** Has it done on this thread. */
const alone = (k: PastKernel): Share => (kind, what, pieces) => { const [a, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0, l = 0, m = 0] = what; k.job(kind, a, b, c, d, e, f, g, h, i, j, l, m, 0, pieces); };

/** A kernel over `bytes` of fresh memory. The size is fixed, so views on it stay good. */
function open(bytes: number): Kernels {
  const k = new WebAssembly.Instance((compiled ??= new WebAssembly.Module(Buffer.from(PAST_WASM, 'base64')))).exports as unknown as Kernels;
  k.mem.grow(Math.ceil(bytes / 65536) - 1 || 1);
  if (!own) return k;
  const { mem } = k, here = own, base = here.at(new Uint8Array(mem.buffer));
  return { mem, score: (q, w, n, blocks, out) => here.score(base, q, w, n, blocks, out), mix: (p, v, n, count, out) => here.mix(base, p, v, n, count, out) };
}

/** `headDim` is how wide a key is, and a value too unless `valueDim` says otherwise. With `kvHeads`, neighbouring heads
 *  look at the same keys and values: that many are kept, and head h reads number h × kvHeads / heads. */
export type PastShape = { layers: number; heads: number; kvHeads?: number; headDim: number; valueDim?: number; maxCtx: number };

/** For a layer walked a second time: it looks at all the first lap kept, and at its own words from number `from` on. */
export type Over = { first: Past; from: number };

export class Past {
  private readonly k: Kernels;
  private readonly blocks: number;
  private readonly keys: number;
  private readonly head: number;
  private readonly wide: number;
  private readonly kept: number;
  private readonly f32: Float32Array;
  /** The numbers a head is asked with, the scores or shares of the words, and the answer: one of each, reused. */
  private readonly q: Float64Array;
  private readonly p: Float64Array;
  private readonly out: Float64Array;
  private readonly start: number;
  private readonly own = own;

  /** `job` has a copy of it made by several threads. */
  constructor(readonly c: PastShape, private readonly job?: Share) {
    this.wide = c.valueDim ?? c.headDim;
    if (this.wide % 2) throw new Error('a head must have an even width');
    this.kept = c.kvHeads ?? c.heads;
    if (c.heads % this.kept) throw new Error(`${c.heads} heads cannot share ${this.kept} keys evenly`);
    this.blocks = Math.ceil(c.maxCtx / 8);
    this.keys = this.blocks * 8 * c.headDim;
    this.head = this.keys + this.blocks * 8 * this.wide;
    const out = 8 * (c.headDim + (c.headDim & 1)), p = out + 8 * this.wide;
    this.start = p + 64 * this.blocks;
    this.k = open(this.start + 4 * this.head * c.layers * this.kept);
    const b = this.k.mem.buffer;
    this.q = new Float64Array(b, 0, c.headDim);
    this.out = new Float64Array(b, out, this.wide);
    this.p = new Float64Array(b, p, 8 * this.blocks);
    this.f32 = new Float32Array(b, this.start);
  }

  /** Where a head's keys start, in float32 steps. Its values follow. Keys: [block of 8 words][place][word]. */
  private at(layer: number, head: number) {
    return this.head * (layer * this.kept + head);
  }
  /** Whether a job in C can read it. */
  get native() { return !!this.own; }
  /** For a job: where the first head's keys lie, the floats from one head to the next, and its values after its keys. */
  get lies() { return { at: placeOf(this.own!, this.f32), head: this.head, keys: this.keys }; }

  put(layer: number, pos: number, key: Float64Array, value: Float64Array) {
    if (pos >= this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    const { headDim: n } = this.c, { f32: f, wide, kept } = this, lane = (pos >> 3) * 8 * n + (pos & 7);
    for (let h = 0; h < kept; h++) {
      const at = this.at(layer, h), o = h * n, vo = h * wide, v = at + this.keys + pos * wide;
      for (let d = 0; d < n; d++) f[at + lane + 8 * d] = key[o + d];
      for (let d = 0; d < wide; d++) f[v + d] = value[vo + d];
    }
  }

  /** One word's attention over the first `count` words: every head's answer, side by side. With `over`, one choice between two memories. */
  attend(layer: number, query: Float64Array, count: number, inv: number, over?: Over): Float64Array {
    const { heads, headDim: n } = this.c, { wide } = this, share = heads / this.kept, all = new Float64Array(heads * wide);
    const banks = over ? [{ past: over.first, from: 0 }, { past: this as Past, from: over.from }] : [{ past: this as Past, from: 0 }];
    for (let h = 0; h < heads; h++) {
      const o = h * n, kept = Math.floor(h / share);
      let max = -Infinity, sum = 0;
      for (const { past: { q, p, k, start }, past, from } of banks) {
        const block = from >> 3;
        for (let d = 0; d < n; d++) q[d] = query[o + d];
        k.score(0, start + 4 * (past.at(layer, kept) + block * 8 * n), n, Math.ceil(count / 8) - block, p.byteOffset + 64 * block);
        for (let j = from; j < count; j++) {
          p[j] *= inv;
          if (p[j] > max) max = p[j];
        }
      }
      for (const { past: { p }, from } of banks) for (let j = from; j < count; j++) sum += p[j] = exp(p[j] - max);
      for (const { past: { p, out, k, start, keys }, past, from } of banks) {
        for (let j = from; j < count; j++) p[j] /= sum;
        out.fill(0);
        k.mix(p.byteOffset + 8 * from, start + 4 * (past.at(layer, kept) + keys + from * wide), wide, count - from, out.byteOffset);
        for (let d = 0; d < wide; d++) all[h * wide + d] += out[d];
      }
    }
    return all;
  }

  /** Neighbouring words' attention at once, their queries one after the other: the first looks at `count` words, each next one at
   *  one more. The same bits as asking `attend` for each. */
  attendAll(layer: number, queries: Float64Array, count: number, inv: number, share?: Share): Float64Array {
    const { heads, headDim: n } = this.c, { wide, own, kept } = this, hk = heads * n, t = queries.length / hk, all = new Float64Array(t * heads * wide);
    if (count + t - 1 > this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    if (!own) {
      for (let i = 0; i < t; i++) all.set(this.attend(layer, queries.subarray(i * hk, (i + 1) * hk), count + i, inv), i * heads * wide);
      return all;
    }
    (share ?? alone(own))(1, this.asks(own, layer, queries, count, inv, all), heads, heads * (n + wide) * t * count);
    return all;
  }

  /** Where everything a job needs to have these queries answered lies. */
  private asks(own: PastKernel, layer: number, queries: Float64Array, count: number, inv: number, all: Float64Array) {
    const { heads, headDim: n } = this.c;
    return [placeOf(own, queries), placeOf(own, this.f32) + 4 * this.at(layer, 0), this.head, this.keys, n, this.wide, heads, heads / this.kept, queries.length / (heads * n), count, inv, placeOf(own, all)];
  }

  /** `attendAll` for several conversations, in one job. Each looks at its own words only, so the bits are those of asking one by one. */
  static attendEach(layer: number, some: { past: Past; queries: Float64Array; count: number }[], inv: number, share?: Share): Float64Array[] {
    const { own, c: { heads, headDim: n }, wide } = some[0].past;
    if (!own || some.length === 1) return some.map((s) => s.past.attendAll(layer, s.queries, s.count, inv, share));
    let work = 0;
    const outs = some.map(({ past, queries, count }) => {
      const t = queries.length / (heads * n);
      if (past.c.heads !== heads) throw new Error('conversations of two models cannot look back together');
      if (count + t - 1 > past.c.maxCtx) throw new Error(`there is room for ${past.c.maxCtx} words`);
      work += heads * (n + wide) * t * count;
      return new Float64Array(t * heads * wide);
    });
    const table = Float64Array.from(some.flatMap(({ past, queries, count }, i) => past.asks(own, layer, queries, count, inv, outs[i])));
    (share ?? alone(own))(9, [placeOf(own, table), heads], some.length * heads, work);
    return outs;
  }

  /** `put` for neighbouring words, the first at `pos`, their keys and values one after the other. */
  putAll(layer: number, pos: number, keys: Float64Array, values: Float64Array, share?: Share) {
    const { headDim: n } = this.c, { wide, own, kept } = this, t = keys.length / (kept * n);
    if (pos + t > this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    if (own) (share ?? alone(own))(6, [placeOf(own, this.f32) + 4 * this.at(layer, 0), this.head, this.keys, n, wide, t, pos, placeOf(own, keys), placeOf(own, values), kept], kept, 4 * keys.length);
    else for (let i = 0; i < t; i++) this.put(layer, pos + i, keys.subarray(i * kept * n, (i + 1) * kept * n), values.subarray(i * kept * wide, (i + 1) * kept * wide));
  }

  /** A new word: its key and value are kept, and it looks at the first `count` words, itself last. */
  look(position: number, key: Float64Array, value: Float64Array, query: Float64Array, count: number, inv: number, over?: Over): Float64Array {
    this.put(0, position, key, value);
    return this.attend(0, query, count, inv, over);
  }

  /** Copy another conversation's first `count` words over this one's. The other one may have room for more or fewer. */
  copy(from: Past, count: number) {
    if (count > this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    const { layers, headDim: n } = this.c, keys = Math.ceil(count / 8) * 8 * n;
    if (this.job && from.own) {
      const a = this.lies, b = from.lies, heads = layers * this.kept, values = count * this.wide;
      return this.job(15, [a.at, b.at, a.head, b.head, a.keys, b.keys, keys, values], heads, heads * (keys + values));
    }
    for (let l = 0; l < layers; l++) for (let h = 0; h < this.kept; h++) {
      const at = this.at(l, h), was = from.at(l, h);
      this.f32.set(from.f32.subarray(was, was + keys), at);
      this.f32.set(from.f32.subarray(was + from.keys, was + from.keys + count * this.wide), at + this.keys);
    }
  }
}

/** Rows times one vector in float64, each row summed first to last, eight rows at a time. The rows must be float32 numbers. */
export class Rows {
  private readonly k: Kernels;
  private readonly x: Float64Array;
  private readonly out: Float64Array;
  private readonly start: number;
  private readonly each: number;
  private readonly own = own;

  constructor(tables: Float64Array[], readonly rows: number, readonly cols: number) {
    const blocks = Math.ceil(rows / 8);
    this.each = blocks * 8 * cols;
    this.start = 8 * cols + 64 * blocks;
    this.k = open(this.start + 4 * this.each * tables.length);
    this.x = new Float64Array(this.k.mem.buffer, 0, cols);
    this.out = new Float64Array(this.k.mem.buffer, 8 * cols, 8 * blocks);
    const f = new Float32Array(this.k.mem.buffer, this.start);
    tables.forEach((w, t) => {
      for (let r = 0; r < rows; r++) for (let i = 0; i < cols; i++) {
        const v = w[r * cols + i];
        if (Math.fround(v) !== v) throw new Error('a row holds a number float32 cannot');
        f[t * this.each + (r >> 3) * 8 * cols + 8 * i + (r & 7)] = v;
      }
    });
  }

  /** Table `t` times several vectors, one after the other: `stride` numbers of answer for each, the rows first. */
  timesAll(t: number, xs: Float64Array, share?: Share): Float64Array {
    const { own, cols, stride } = this, many = xs.length / cols, out = new Float64Array(many * stride);
    if (own) (share ?? alone(own))(7, [placeOf(own, xs), cols, placeOf(own, new Uint8Array(this.k.mem.buffer, this.start)) + 4 * this.each * t, stride / 8, placeOf(own, out)], many, xs.length * stride);
    else for (let i = 0; i < many; i++) out.set(this.times(t, xs.subarray(i * cols, (i + 1) * cols)), i * stride);
    return out;
  }
  get stride() { return this.out.length; }

  /** Table `t` times `x`. The answer is reused by the next call. */
  times(t: number, x: Float64Array): Float64Array {
    this.x.set(x);
    this.k.score(0, this.start + 4 * this.each * t, this.cols, Math.ceil(this.rows / 8), this.out.byteOffset);
    return this.out;
  }
}
