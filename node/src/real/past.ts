// What a conversation has read so far, as attention needs it: a key and a value per word, layer and head. It lives in
// its own WebAssembly memory, next to the kernel that reads it (past.wat), and gives the same bits as the plain loops.
import { PAST_WASM } from './past.wasm.ts';

type Kernels = {
  mem: WebAssembly.Memory;
  score: (q: number, k: number, n: number, blocks: number, out: number) => void;
  mix: (p: number, v: number, n: number, count: number, out: number) => void;
};
let compiled: WebAssembly.Module | undefined;

/** A kernel over `bytes` of fresh memory. The size is fixed, so views on it stay good. */
function open(bytes: number): Kernels {
  const k = new WebAssembly.Instance((compiled ??= new WebAssembly.Module(Buffer.from(PAST_WASM, 'base64')))).exports as unknown as Kernels;
  k.mem.grow(Math.ceil(bytes / 65536) - 1 || 1);
  return k;
}

export type PastShape = { layers: number; heads: number; headDim: number; maxCtx: number };

export class Past {
  private readonly k: Kernels;
  private readonly blocks: number;
  private readonly head: number;
  private readonly f32: Float32Array;
  /** The numbers a head is asked with, the scores or shares of the words, and the answer: one of each, reused. */
  private readonly q: Float64Array;
  private readonly p: Float64Array;
  private readonly out: Float64Array;
  private readonly start: number;

  constructor(readonly c: PastShape) {
    if (c.headDim % 2) throw new Error('a head must have an even width');
    this.blocks = Math.ceil(c.maxCtx / 8);
    this.head = this.blocks * 8 * c.headDim;
    this.start = 16 * c.headDim + 64 * this.blocks;
    this.k = open(this.start + 8 * this.head * c.layers * c.heads);
    const b = this.k.mem.buffer;
    this.q = new Float64Array(b, 0, c.headDim);
    this.out = new Float64Array(b, 8 * c.headDim, c.headDim);
    this.p = new Float64Array(b, 16 * c.headDim, 8 * this.blocks);
    this.f32 = new Float32Array(b, this.start);
  }

  /** Where a head's keys start, in float32 steps. Its values follow. Keys: [block of 8 words][place][word]. */
  private at(layer: number, head: number) {
    return 2 * this.head * (layer * this.c.heads + head);
  }

  put(layer: number, pos: number, key: Float64Array, value: Float64Array) {
    const { heads, headDim: n } = this.c, f = this.f32, lane = (pos >> 3) * 8 * n + (pos & 7);
    for (let h = 0; h < heads; h++) {
      const at = this.at(layer, h), o = h * n, v = at + this.head + pos * n;
      for (let d = 0; d < n; d++) f[at + lane + 8 * d] = key[o + d];
      for (let d = 0; d < n; d++) f[v + d] = value[o + d];
    }
  }

  /** One word's attention over the first `count` words: every head's answer, side by side. */
  attend(layer: number, query: Float64Array, count: number, inv: number): Float64Array {
    const { heads, headDim: n } = this.c, { q, p, out } = this, all = new Float64Array(heads * n);
    for (let h = 0; h < heads; h++) {
      const at = this.start + 4 * this.at(layer, h), o = h * n;
      for (let d = 0; d < n; d++) q[d] = query[o + d];
      this.k.score(0, at, n, Math.ceil(count / 8), p.byteOffset);
      let max = -Infinity;
      for (let j = 0; j < count; j++) {
        p[j] *= inv;
        if (p[j] > max) max = p[j];
      }
      let sum = 0;
      for (let j = 0; j < count; j++) sum += p[j] = Math.exp(p[j] - max);
      for (let j = 0; j < count; j++) p[j] /= sum;
      out.fill(0);
      this.k.mix(p.byteOffset, at + 4 * this.head, n, count, out.byteOffset);
      all.set(out, o);
    }
    return all;
  }

  /** Copy another conversation's first `count` words over this one's. */
  copy(from: Past, count: number) {
    const { layers, heads, headDim: n } = this.c, keys = Math.ceil(count / 8) * 8 * n;
    for (let l = 0; l < layers; l++) for (let h = 0; h < heads; h++) {
      const at = this.at(l, h);
      this.f32.set(from.f32.subarray(at, at + keys), at);
      this.f32.set(from.f32.subarray(at + this.head, at + this.head + count * n), at + this.head);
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

  /** Table `t` times `x`. The answer is reused by the next call. */
  times(t: number, x: Float64Array): Float64Array {
    this.x.set(x);
    this.k.score(0, this.start + 4 * this.each * t, this.cols, Math.ceil(this.rows / 8), this.out.byteOffset);
    return this.out;
  }
}
