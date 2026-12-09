// Integer arithmetic for a real model, so a split run gives the same bits on any machine.
//
// Weights are int8 with one float64 scale per row. Activations are quantised per vector to 12-bit integers held in
// int16. Every dot product is an exact integer sum (at most 2048 x 127 x 2047, well inside int32), computed by a small
// WebAssembly SIMD kernel or by plain JavaScript; both give the same integer, so the order of the additions never
// matters. Scaling back to floating point happens after the sum, in a fixed order.
import { KERNELS_WASM } from './kernels.wasm.ts';

export const ACT_MAX = 2047;
export const W_MAX = 127;
const PAGE = 65536;
/** One arena stays under 2 GiB, so every offset is a positive 32-bit integer on both sides of the kernel call. */
export const MAX_BYTES = 2 ** 31 - PAGE;

type Kernels = { mem: WebAssembly.Memory; matmul: (w: number, rows: number, cols: number, x: number, t: number, out: number) => void };

/** One linear address space holding weights and scratch. Pointers are byte offsets into it. */
export class Arena {
  private k: Kernels;
  private top = 0;
  readonly scratchIn: number;
  readonly scratchOut: number;
  readonly inBytes: number;
  readonly outBytes: number;

  constructor(o: { scratchInBytes?: number; scratchOutBytes?: number } = {}) {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(KERNELS_WASM, 'base64')));
    const e = inst.exports as unknown as Kernels;
    this.k = { mem: e.mem, matmul: e.matmul };
    this.inBytes = o.scratchInBytes ?? 8 << 20;
    this.outBytes = o.scratchOutBytes ?? 8 << 20;
    this.scratchIn = this.alloc(this.inBytes);
    this.scratchOut = this.alloc(this.outBytes);
  }

  get bytes() {
    return this.top;
  }

  /** Make room for `n` more bytes up front, so loading never grows the memory one matrix at a time. */
  reserve(n: number) {
    this.grow(Math.ceil(this.top / 16) * 16 + n);
  }

  private grow(end: number) {
    if (end > MAX_BYTES) throw new Error(`an arena holds at most ${MAX_BYTES} bytes; asked for ${end}`);
    const have = this.k.mem.buffer.byteLength;
    if (end > have) this.k.mem.grow(Math.ceil((end - have) / PAGE));
  }

  /** Take `n` bytes, 16-byte aligned. Plain arithmetic, not bit operations: offsets pass 2^31. */
  alloc(n: number): number {
    const at = Math.ceil(this.top / 16) * 16;
    this.grow(at + n);
    this.top = at + n;
    return at;
  }

  i8(ptr: number, n: number) {
    return new Int8Array(this.k.mem.buffer, ptr, n);
  }
  i16(ptr: number, n: number) {
    return new Int16Array(this.k.mem.buffer, ptr, n);
  }
  i32(ptr: number, n: number) {
    return new Int32Array(this.k.mem.buffer, ptr, n);
  }

  matmulRaw(w: number, rows: number, cols: number, x: number, t: number, out: number) {
    this.k.matmul(w, rows, cols, x, t, out);
  }
}

/** A weight matrix held as int8 rows in an arena. */
export type QMatrix = { ptr: number; rows: number; cols: number; scale: Float64Array };

/** Quantise a row-major float32 matrix into the arena. Same input, same bytes, on every machine. */
export function quantMatrix(a: Arena, src: Float32Array, rows: number, cols: number): QMatrix {
  if (src.length !== rows * cols) throw new Error(`matrix is ${src.length} values, expected ${rows}x${cols}`);
  if (cols % 16 !== 0) throw new Error('columns must be a multiple of 16');
  const ptr = a.alloc(rows * cols);
  const q = a.i8(ptr, rows * cols);
  const scale = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    const o = r * cols;
    let m = 0;
    for (let c = 0; c < cols; c++) {
      const v = Math.abs(src[o + c]);
      if (v > m) m = v;
    }
    const s = m / W_MAX;
    scale[r] = s;
    if (s === 0) continue;
    for (let c = 0; c < cols; c++) {
      const v = Math.round(src[o + c] / s);
      q[o + c] = v > W_MAX ? W_MAX : v < -W_MAX ? -W_MAX : v;
    }
  }
  return { ptr, rows, cols, scale };
}

/** Quantise one activation vector to 12-bit integers. Returns the scale; writes `dst`. */
export function quantVec(x: ArrayLike<number>, dst: Int16Array, at = 0): number {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(x[i]);
    if (v > m) m = v;
  }
  const s = m / ACT_MAX;
  if (s === 0) {
    dst.fill(0, at, at + n);
    return 0;
  }
  for (let i = 0; i < n; i++) {
    const v = Math.round(x[i] / s);
    dst[at + i] = v > ACT_MAX ? ACT_MAX : v < -ACT_MAX ? -ACT_MAX : v;
  }
  return s;
}

/** A batch of quantised vectors: `t` rows of `n` int16 values, one scale each. */
export type QBatch = { q: Int16Array; scale: Float64Array; t: number; n: number };

export function quantBatch(xs: ArrayLike<number>[], n: number): QBatch {
  const t = xs.length;
  const q = new Int16Array(t * n);
  const scale = new Float64Array(t);
  for (let k = 0; k < t; k++) {
    if (xs[k].length !== n) throw new Error(`vector ${k} has ${xs[k].length} values, expected ${n}`);
    scale[k] = quantVec(xs[k], q, k * n);
  }
  return { q, scale, t, n };
}

/** y[k][r] = (sum_c W[r][c] * x[k][c]) * wscale[r] * xscale[k], for every row r and vector k. */
export function matmul(a: Arena, m: QMatrix, x: QBatch, useJs = false): Float64Array {
  if (x.n !== m.cols) throw new Error(`input has ${x.n} values, matrix wants ${m.cols}`);
  const out = new Float64Array(x.t * m.rows);
  const perIn = m.cols * 2;
  const chunkT = Math.max(1, Math.min(Math.floor(a.inBytes / perIn), Math.floor(a.outBytes / (m.rows * 4))));
  if (chunkT < 1) throw new Error('scratch too small');
  for (let k0 = 0; k0 < x.t; k0 += chunkT) {
    const t = Math.min(chunkT, x.t - k0);
    const acc = useJs ? matmulJs(a, m, x, k0, t) : matmulWasm(a, m, x, k0, t);
    for (let k = 0; k < t; k++) {
      const xs = x.scale[k0 + k];
      const o = (k0 + k) * m.rows;
      for (let r = 0; r < m.rows; r++) out[o + r] = acc[k * m.rows + r] * m.scale[r] * xs;
    }
  }
  return out;
}

function matmulWasm(a: Arena, m: QMatrix, x: QBatch, k0: number, t: number): Int32Array {
  a.i16(a.scratchIn, t * m.cols).set(x.q.subarray(k0 * m.cols, (k0 + t) * m.cols));
  a.matmulRaw(m.ptr, m.rows, m.cols, a.scratchIn, t, a.scratchOut);
  return Int32Array.from(a.i32(a.scratchOut, t * m.rows));
}

function matmulJs(a: Arena, m: QMatrix, x: QBatch, k0: number, t: number): Int32Array {
  const w = a.i8(m.ptr, m.rows * m.cols);
  const out = new Int32Array(t * m.rows);
  for (let r = 0; r < m.rows; r++) {
    const ro = r * m.cols;
    for (let k = 0; k < t; k++) {
      const xo = (k0 + k) * m.cols;
      let acc = 0;
      for (let c = 0; c < m.cols; c++) acc = (acc + w[ro + c] * x.q[xo + c]) | 0;
      out[k * m.rows + r] = acc;
    }
  }
  return out;
}

/** bfloat16 bytes to float32 values. */
export function bf16ToF32(bytes: Uint8Array): Float32Array {
  const n = bytes.length >> 1;
  const out = new Float32Array(n);
  const u32 = new Uint32Array(out.buffer);
  for (let i = 0; i < n; i++) u32[i] = (bytes[2 * i] | (bytes[2 * i + 1] << 8)) << 16;
  return out;
}

/** Quantise a bfloat16 matrix straight from its bytes, one row at a time, without a float32 copy of the whole. */
export function quantMatrixBf16(a: Arena, bytes: Uint8Array, rows: number, cols: number): QMatrix {
  if (bytes.length !== rows * cols * 2) throw new Error(`matrix is ${bytes.length} bytes, expected ${rows}x${cols} bf16`);
  if (cols % 16 !== 0) throw new Error('columns must be a multiple of 16');
  const ptr = a.alloc(rows * cols);
  const scale = new Float64Array(rows);
  const row = new Float32Array(cols);
  const u32 = new Uint32Array(row.buffer);
  for (let r = 0; r < rows; r++) {
    const o = r * cols * 2;
    let m = 0;
    for (let c = 0; c < cols; c++) {
      u32[c] = (bytes[o + 2 * c] | (bytes[o + 2 * c + 1] << 8)) << 16;
      const v = Math.abs(row[c]);
      if (v > m) m = v;
    }
    const s = m / W_MAX;
    scale[r] = s;
    const q = a.i8(ptr + r * cols, cols);
    if (s === 0) continue;
    for (let c = 0; c < cols; c++) {
      const v = Math.round(row[c] / s);
      q[c] = v > W_MAX ? W_MAX : v < -W_MAX ? -W_MAX : v;
    }
  }
  return { ptr, rows, cols, scale };
}
