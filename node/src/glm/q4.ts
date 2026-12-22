// One GLM-5.2 expert at 4 bits, computed in integers so every honest seat returns the same bytes.
//
// GLM-5.2's routed expert is three matrices: gate and up (2,048 x 6,144) and down (6,144 x 2,048), joined by SiLU.
// Weights are 4-bit in blocks of 64. A block has a 16-bit integer scale, a row has one float32 unit, so a row's sum is
// an exact integer whatever order it is added in, and scaling happens once at the end. A seat is 20.09 MB this way,
// and 19,200 of them are 385.8 GB.
import { ACT_MAX, quantBatch, type QBatch } from '../real/arena.ts';
import { Q4_DOT_WASM, Q4_WASM } from './q4.wasm.ts';

export const GLM_EXPERT = { hidden: 6144, inter: 2048 } as const;
export type ExpertShape = { hidden: number; inter: number };
export const BLOCK = 64;
const W4 = 7;
const S16 = 65535;
const PAGE = 65536;

/** Bytes of one matrix: half a byte a weight, two bytes a block, four bytes a row. */
export const matrixBytes = (rows: number, cols: number) => (rows * cols) / 2 + (rows * cols * 2) / BLOCK + rows * 4;
export const seatBytes = (e: ExpertShape = GLM_EXPERT) => 2 * matrixBytes(e.inter, e.hidden) + matrixBytes(e.hidden, e.inter);

/** The three packed matrices of a seat, in the order they are laid end to end. */
export const seatLayout = (e: ExpertShape = GLM_EXPERT) => ([['gate', e.inter, e.hidden], ['up', e.inter, e.hidden], ['down', e.hidden, e.inter]] as const)
  .map(([name, rows, cols]) => ({ name, dtype: `Q4_B${BLOCK}`, shape: [rows, cols], bytes: matrixBytes(rows, cols) }));

type Exports = {
  mem: WebAssembly.Memory;
  matmul: (w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix?: number, pairs?: number) => void;
  /** Only in the dot-product module: lays inputs out the way it reads them. */
  split?: (x: number, blocks: number, fix: number) => void;
};
/** `dot` and `pairs` are two ways through q4-dot.wat, one quicker on ARM and one on x86. `plain` is q4.wat, which runs anywhere. */
export type Kernel = 'dot' | 'pairs' | 'plain';
export const KERNELS = ['dot', 'pairs', 'plain'] as const;
const compiled: { dot?: WebAssembly.Module; plain?: WebAssembly.Module } = {};
const compile = (k: Kernel) => (k === 'plain'
  ? (compiled.plain ??= new WebAssembly.Module(Buffer.from(Q4_WASM, 'base64')))
  : (compiled.dot ??= new WebAssembly.Module(Buffer.from(Q4_DOT_WASM, 'base64'))));

let picked: Kernel | null = null;
/**
 * The quickest kernel for this machine's kind of chip, as long as it gives the plain one's integers on the hardest inputs there are.
 * Chosen by chip and not by a stopwatch: V8 runs a new kernel through a rough first translation, and timing that picks the wrong one.
 */
export function kernel(): Kernel {
  if (picked) return picked;
  const want: Kernel = process.arch === 'arm64' ? 'dot' : 'pairs';
  if (!WebAssembly.validate(Buffer.from(Q4_DOT_WASM, 'base64'))) return (picked = 'plain');
  const right = hardest('plain');
  return (picked = hardest(want).every((v, i) => v === right[i]) ? want : 'plain');
}

/** Row sums where every product is as large as it gets, then where signs and sizes are mixed. */
export function hardest(k: Kernel): Float64Array {
  const rows = 5, cols = 2 * BLOCK, nw = (rows * cols) / 2, ns = (rows * cols * 2) / BLOCK;
  const mem = new SeatMemory(3, { hidden: cols, inter: rows }, k), w = mem.alloc(nw), s = mem.alloc(ns);
  mem.u8(w, nw).set(Uint8Array.from({ length: nw }, (_, i) => (i < cols / 2 ? 0x77 : i < cols ? 0x99 : (((i * 37) % 15) + 9) % 16 | ((((i * 53) % 15) + 9) % 16 << 4))));
  mem.u8(s, ns).fill(255);
  const q = Int16Array.from({ length: 3 * cols }, (_, i) => (i < cols ? ACT_MAX : i < 2 * cols ? -ACT_MAX : ((i * 2477) % (2 * ACT_MAX + 1)) - ACT_MAX));
  return mem.sums({ w, s, unit: new Float32Array(rows), rows, cols }, { q, scale: new Float64Array(3), t: 3, n: cols }, 0, 3).slice();
}

/** What one block of memory holds: 2 GiB, about 105 seats. */
export const BLOCK_BYTES = 2 ** 31 - PAGE;

/** Memory for a run of seats and the kernel that reads it. */
export class SeatMemory {
  private readonly e: Exports;
  private top = 0;
  private readonly inPtr: number;
  private readonly outPtr: number;
  private readonly fixPtr: number;

  constructor(readonly maxTokens = 64, readonly shape: ExpertShape = GLM_EXPERT, readonly runs: Kernel = kernel()) {
    this.e = new WebAssembly.Instance(compile(runs)).exports as unknown as Exports;
    const wide = Math.max(shape.hidden, shape.inter);
    this.inPtr = this.alloc(maxTokens * wide * 2);
    this.fixPtr = this.alloc((maxTokens * wide * 16) / BLOCK);
    this.outPtr = this.alloc(maxTokens * wide * 8);
  }

  get bytes() {
    return this.top;
  }

  alloc(n: number): number {
    const at = Math.ceil(this.top / 16) * 16;
    const end = at + n;
    if (end > BLOCK_BYTES) throw new Error('this block of seat memory is full; open another');
    const have = this.e.mem.buffer.byteLength;
    if (end > have) this.e.mem.grow(Math.ceil((end - have) / PAGE));
    this.top = end;
    return at;
  }

  u8(ptr: number, n: number) {
    return new Uint8Array(this.e.mem.buffer, ptr, n);
  }

  /** Exact integer row sums for `t` inputs, as float64. */
  sums(m: Q4Matrix, x: QBatch, k0: number, t: number): Float64Array {
    new Int16Array(this.e.mem.buffer, this.inPtr, t * m.cols).set(x.q.subarray(k0 * m.cols, (k0 + t) * m.cols));
    this.e.split?.(this.inPtr, (t * m.cols) / BLOCK, this.fixPtr);
    this.e.matmul(m.w, m.s, m.rows, m.cols, this.inPtr, t, this.outPtr, this.fixPtr, this.runs === 'pairs' ? 1 : 0);
    return new Float64Array(this.e.mem.buffer, this.outPtr, t * m.rows);
  }
}

/** Where a matrix sits: 4-bit weights, block scales, and the unit of each row. */
export type Q4Matrix = { w: number; s: number; unit: Float32Array; rows: number; cols: number };
export type Q4Expert = { gate: Q4Matrix; up: Q4Matrix; down: Q4Matrix };

/**
 * The block scale that loses the least. Dividing by the largest weight wastes the four bits on one outlier, so try letting
 * the largest few clip and keep the scale whose least-squares fit explains the most of the block.
 */
const size = new Float64Array(BLOCK);
function fitScale(src: ArrayLike<number>, o: number, top: number): number {
  let best = 0, scale = top / W4;
  for (let c = 0; c < BLOCK; c++) size[c] = Math.abs(src[o + c]);
  for (let reach = W4; reach <= 12; reach += 0.5) {
    const inv = reach / top;
    let wq = 0, qq = 0;
    for (let c = 0; c < BLOCK; c++) {
      const w = size[c], n = (w * inv + 0.5) | 0, q = n > W4 ? W4 : n;
      wq += w * q;
      qq += q * q;
    }
    if (wq * wq > best * qq) { best = (wq * wq) / qq; scale = wq / qq; }
  }
  return scale;
}

/** Quantise a row-major matrix to the bytes a seat stores and serves. Same input, same bytes, and each row's depend on that row alone. */
export function packMatrix(src: ArrayLike<number>, rows: number, cols: number, fit = true): Uint8Array {
  if (src.length !== rows * cols) throw new Error(`matrix is ${src.length} values, expected ${rows}x${cols}`);
  if (cols % BLOCK !== 0) throw new Error(`columns must be a multiple of ${BLOCK}`);
  const out = new Uint8Array(matrixBytes(rows, cols));
  const blocks = cols / BLOCK, sAt = (rows * cols) / 2, uAt = sAt + rows * blocks * 2;
  const view = new DataView(out.buffer);
  const top = new Float64Array(blocks);
  for (let r = 0; r < rows; r++) {
    let m = 0;
    for (let b = 0; b < blocks; b++) {
      let t = 0;
      for (let c = 0, o = r * cols + b * BLOCK; c < BLOCK; c++) t = Math.max(t, Math.abs(src[o + c]));
      if (!Number.isFinite(t)) throw new Error(`row ${r} has a weight that is not a number`);
      top[b] = t === 0 ? 0 : fit ? fitScale(src, r * cols + b * BLOCK, t) : t / W4;
      m = Math.max(m, top[b]);
    }
    const unit = Math.fround(m / S16);
    view.setFloat32(uAt + r * 4, unit, true);
    if (unit === 0) continue;
    for (let b = 0; b < blocks; b++) {
      const s = Math.min(S16, Math.round(top[b] / unit));
      view.setUint16(sAt + (r * blocks + b) * 2, s, true);
      if (s === 0) continue;
      const o = r * cols + b * BLOCK, at = o / 2;
      for (let c = 0; c < BLOCK; c++) {
        const v = Math.max(-W4, Math.min(W4, Math.round(src[o + c] / (s * unit)))) & 15;
        out[at + (c >> 5) * 16 + (c & 15)] |= c & 16 ? v << 4 : v;
      }
    }
  }
  return out;
}

export type Passes = 1 | 2;
/** A matrix as one packed copy, or as one packed copy and one of everything it missed, end to end. */
export function packPasses(w: Float32Array, rows: number, cols: number, passes: Passes): Buffer {
  const first = packMatrix(w, rows, cols);
  if (passes === 1) return Buffer.from(first.buffer);
  const had = unpackMatrix(first, rows, cols);
  return Buffer.concat([first, packMatrix(had.map((v, i) => w[i] - v), rows, cols)]);
}

export const packExpert = (g: ArrayLike<number>, u: ArrayLike<number>, d: ArrayLike<number>, e: ExpertShape = GLM_EXPERT, fit = true) =>
  Buffer.concat([packMatrix(g, e.inter, e.hidden, fit), packMatrix(u, e.inter, e.hidden, fit), packMatrix(d, e.hidden, e.inter, fit)]);

/** Put one packed matrix in memory, ready to multiply. */
export function placeMatrix(mem: SeatMemory, blob: Uint8Array, rows: number, cols: number): Q4Matrix {
  return fill(mem, { w: mem.alloc((rows * cols) / 2), s: mem.alloc((rows * cols * 2) / BLOCK), unit: new Float32Array(rows), rows, cols }, blob);
}

/** Writes a packed matrix where another of the same size was, or where one is about to be for the first time. */
function fill(mem: SeatMemory, m: Q4Matrix, blob: Uint8Array): Q4Matrix {
  const { rows, cols } = m, nw = (rows * cols) / 2, ns = (rows * cols * 2) / BLOCK;
  if (blob.length !== matrixBytes(rows, cols)) throw new Error(`a ${rows}x${cols} matrix is ${matrixBytes(rows, cols)} bytes, got ${blob.length}`);
  mem.u8(m.w, nw).set(blob.subarray(0, nw));
  mem.u8(m.s, ns).set(blob.subarray(nw, nw + ns));
  // Copied, not sliced: a Buffer's slice shares its parent's memory, and .buffer would then start at the wrong byte.
  new Uint8Array(m.unit.buffer).set(blob.subarray(nw + ns));
  return m;
}

/** Put a seat's bytes in memory, ready to answer: in new memory, or over a seat that is no longer needed. */
export function seatExpert(mem: SeatMemory, blob: Uint8Array, over?: Q4Expert): Q4Expert {
  const { hidden, inter } = mem.shape, one = matrixBytes(inter, hidden);
  if (blob.length !== seatBytes(mem.shape)) throw new Error(`a seat is ${seatBytes(mem.shape)} bytes, got ${blob.length}`);
  const put = (at: number, rows: number, cols: number, old?: Q4Matrix) => {
    const b = blob.subarray(at, at + matrixBytes(rows, cols));
    return old ? fill(mem, old, b) : placeMatrix(mem, b, rows, cols);
  };
  return { gate: put(0, inter, hidden, over?.gate), up: put(one, inter, hidden, over?.up), down: put(2 * one, hidden, inter, over?.down) };
}

/** The weights a packed matrix stands for. */
export function unpackMatrix(blob: Uint8Array, rows: number, cols: number): Float32Array {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.length), blocks = cols / BLOCK, sAt = (rows * cols) / 2, uAt = sAt + rows * blocks * 2;
  const out = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const unit = view.getFloat32(uAt + r * 4, true);
    for (let b = 0; b < blocks; b++) {
      const o = r * cols + b * BLOCK, scale = view.getUint16(sAt + (r * blocks + b) * 2, true) * unit;
      for (let c = 0; c < BLOCK; c++) {
        const byte = blob[o / 2 + (c >> 5) * 16 + (c & 15)], n = c & 16 ? byte >> 4 : byte & 15;
        out[o + c] = (n > 7 ? n - 16 : n) * scale;
      }
    }
  }
  return out;
}

/** The same sums in plain JavaScript: slow, obvious, and what the kernel is tested against. */
export function sumsJs(mem: SeatMemory, m: Q4Matrix, x: QBatch, k0: number, t: number): Float64Array {
  const w = mem.u8(m.w, (m.rows * m.cols) / 2), s = mem.u8(m.s, (m.rows * m.cols * 2) / BLOCK), blocks = m.cols / BLOCK;
  const out = new Float64Array(t * m.rows);
  for (let r = 0; r < m.rows; r++)
    for (let k = 0; k < t; k++) {
      let acc = 0;
      for (let b = 0; b < blocks; b++) {
        let sum = 0;
        for (let c = 0; c < BLOCK; c++) {
          const byte = w[(r * m.cols + b * BLOCK) / 2 + (c >> 5) * 16 + (c & 15)];
          const n = c & 16 ? byte >> 4 : byte & 15;
          sum += (n > 7 ? n - 16 : n) * x.q[(k0 + k) * m.cols + b * BLOCK + c];
        }
        const i = (r * blocks + b) * 2;
        acc += sum * (s[i] | (s[i + 1] << 8));
      }
      out[k * m.rows + r] = acc;
    }
  return out;
}

export function matmulQ4(mem: SeatMemory, m: Q4Matrix, x: QBatch, useJs = false): Float64Array {
  if (x.n !== m.cols) throw new Error(`input has ${x.n} values, matrix wants ${m.cols}`);
  const out = new Float64Array(x.t * m.rows);
  for (let k0 = 0; k0 < x.t; k0 += mem.maxTokens) {
    const t = Math.min(mem.maxTokens, x.t - k0);
    const acc = useJs ? sumsJs(mem, m, x, k0, t) : mem.sums(m, x, k0, t);
    for (let k = 0; k < t; k++) for (let r = 0, o = (k0 + k) * m.rows; r < m.rows; r++) out[o + r] = acc[k * m.rows + r] * m.unit[r] * x.scale[k0 + k];
  }
  return out;
}

const silu = (v: number) => v / (1 + Math.exp(-v));

/** One seat's whole job: 6,144 numbers in, 6,144 numbers out, for each token in the batch. */
export function answer(mem: SeatMemory, e: Q4Expert, x: QBatch, useJs = false): Float32Array {
  const g = matmulQ4(mem, e.gate, x, useJs), u = matmulQ4(mem, e.up, x, useJs), n = mem.shape.inter;
  const mid = Array.from({ length: x.t }, () => new Float64Array(n));
  for (let k = 0; k < x.t; k++) for (let i = 0; i < n; i++) mid[k][i] = silu(g[k * n + i]) * u[k * n + i];
  return Float32Array.from(matmulQ4(mem, e.down, quantBatch(mid, n), useJs));
}
