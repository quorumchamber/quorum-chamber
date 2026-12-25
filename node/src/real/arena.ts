// Integer arithmetic for a real model, so a split run gives the same bits on any machine.
//
// Weights are int8 with one float64 scale per row. Activations are quantised per vector to 12-bit integers held in
// int16. Every dot product is an exact integer sum (at most 2048 x 127 x 2047, well inside int32), computed by a small
// WebAssembly SIMD kernel or by plain JavaScript; both give the same integer, so the order of the additions never
// matters. Scaling back to floating point happens after the sum, in a fixed order.
import { Worker } from 'node:worker_threads';
import { KERNELS_WASM, KERNELS_WASM_SHARED } from './kernels.wasm.ts';
import { silu } from '../model/exp.ts';
import { placeOf, type Job, type Share } from './past.ts';

export const ACT_MAX = 2047;
export const W_MAX = 127;
const PAGE = 65536;
/** One arena stays under 2 GiB, so every offset is a positive 32-bit integer on both sides of the kernel call. */
export const MAX_BYTES = 2 ** 31 - PAGE;

type Kernels = {
  mem: WebAssembly.Memory;
  matmul: (w: number, rows: number, cols: number, x: number, t: number, out: number) => void;
  matmul_rows: (w: number, rows: number, cols: number, x: number, t: number, out: number, r0: number, r1: number) => void;
};

/** Rows of a product on a kernel compiled for this machine's chip (src/native.ts): on our own servers, never on a holder's. */
export type RowsKernel = {
  name: string;
  /** What a thread loads it from. */
  file: string;
  /** Where a view's memory is. It must outlive every use of the number. */
  at(view: Uint8Array): number;
  rows8(base: number, w: number, rows: number, cols: number, x: number, t: number, out: number, r0: number, r1: number): void;
  /** A piece of one of the floor's jobs between two products. */
  job?: Job;
};

const SHARED_PAGES = 32768;

function compiled(native: RowsKernel, mem: WebAssembly.Memory): Kernels {
  let buffer: ArrayBufferLike | null = null, base = 0;
  // Memory that grows gets a new buffer, and may have moved.
  const here = () => { if (mem.buffer !== buffer) base = native.at(new Uint8Array(buffer = mem.buffer)); return base; };
  return {
    mem,
    matmul: (w, rows, cols, x, t, out) => native.rows8(here(), w, rows, cols, x, t, out, 0, rows),
    matmul_rows: (w, rows, cols, x, t, out, r0, r1) => native.rows8(here(), w, rows, cols, x, t, out, r0, r1),
  };
}

// The threads' control block. A job is put up in this order: what to do, no piece done yet, and last how many pieces there
// are to take. Pieces are taken by counting that number down, so the number a thread gets says by itself whether there was
// one: a thread that wakes late, even between two jobs, takes nothing or takes a piece of the job that is really there.
// WHAT holds a product's six numbers. One of native.c's jobs has -1 there first, and its own numbers, whole addresses among them, are floats elsewhere.
const GO = 0, LEFT = 1, DONE = 2, PIECES = 3, STEP = 4, WHAT = 5, SLOTS = 12, MORE = 13;
/** Fewer weights than this aren't worth a piece of their own. */
const PIECE = 1 << 18;
/** A job of fewer multiplications than this stays on one thread. */
const JOB_WORK = 1 << 17;
/** Turns a thread looks for the next product before it sleeps: a layer's come one after the other, and waking takes longer than one of them. */
const SPIN = 20_000;
/** Takes pieces of rows until none are left. Runs in the arena's own thread, and as text in the others. */
function takeRows(c: Int32Array, rows: Kernels['matmul_rows'], f: Float64Array, job?: Job) {
  for (let i = Atomics.sub(c, 1, 1) - 1; i >= 0; i = Atomics.sub(c, 1, 1) - 1) {
    const step = c[4], all = c[6];
    if (c[5] < 0) job!(f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], f[9], f[10], f[11], f[12], i * step, Math.min(all, (i + 1) * step));
    else rows(c[5], all, c[7], c[8], c[9], c[10], i * step, Math.min(all, (i + 1) * step));
    if (Atomics.add(c, 2, 1) + 1 === c[3]) Atomics.notify(c, 2);
  }
}

const WORKER = `
const { workerData } = require('node:worker_threads');
const { mod, mem, ctl, more, file } = workerData;
let rows = new WebAssembly.Instance(mod, { env: { mem } }).exports.matmul_rows, job;
if (file) {
  const m = { exports: {} };
  process.dlopen(m, file);
  const base = m.exports.at(new Uint8Array(mem.buffer));
  rows = (...a) => m.exports.rows8(base, ...a);
  job = m.exports.job;
}
const c = new Int32Array(ctl), f = new Float64Array(more), take = ${takeRows.toString()};
for (let seen = 0;;) {
  for (let turns = 0; Atomics.load(c, ${GO}) === seen; turns++) if (turns > ${SPIN}) Atomics.wait(c, ${GO}, seen);
  seen = Atomics.load(c, ${GO});
  if (seen < 0) break;
  take(c, rows, f, job);
}
`;

/**
 * Worker threads that share the arena's memory and split one matmul by rows. Every row is the same exact integer
 * sum whichever thread computes it, so a threaded floor gives the same bits as a single-threaded one.
 */
class Pool {
  private readonly ctl = new Int32Array(new SharedArrayBuffer(SLOTS * 4));
  private readonly more = new Float64Array(new SharedArrayBuffer(MORE * 8));
  private readonly workers: Worker[] = [];

  constructor(mod: WebAssembly.Module, mem: WebAssembly.Memory, n: number, private readonly native?: RowsKernel | null) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(WORKER, { eval: true, workerData: { mod, mem, ctl: this.ctl.buffer, more: this.more.buffer, file: native?.file } });
      w.unref();
      this.workers.push(w);
    }
  }

  get size() {
    return this.workers.length + 1;
  }

  run(k: Kernels, w: number, rows: number, cols: number, x: number, t: number, out: number) {
    this.ctl.set([w, rows, cols, x, t, out], WHAT);
    this.share(rows, Math.ceil(rows / Math.max(1, Math.min(rows, this.size * 4, Math.ceil((rows * cols * t) / PIECE)))), k.matmul_rows);
  }

  job(kind: number, what: number[], pieces: number) {
    this.more[0] = kind;
    this.more.set(what, 1);
    this.ctl.set([-1, pieces], WHAT);
    this.share(pieces, Math.ceil(pieces / (this.size * 4)), () => {});
  }

  /** `all` rows, heads or words, `step` to a piece. */
  private share(all: number, step: number, rows: Kernels['matmul_rows']) {
    const c = this.ctl, pieces = Math.ceil(all / step);
    c[PIECES] = pieces;
    c[STEP] = step;
    Atomics.store(c, DONE, 0);
    Atomics.store(c, LEFT, pieces);
    Atomics.store(c, GO, (c[GO] + 1) & 0x3fffffff);
    Atomics.notify(c, GO);
    takeRows(c, rows, this.more, this.native?.job);
    for (let turns = 0, d = Atomics.load(c, DONE); d < pieces; d = Atomics.load(c, DONE)) if (turns++ > SPIN) Atomics.wait(c, DONE, d);
  }

  close() {
    Atomics.store(this.ctl, GO, -1);
    Atomics.notify(this.ctl, GO);
    return Promise.all(this.workers.map((w) => w.terminate()));
  }
}

/** One linear address space holding weights and scratch. Pointers are byte offsets into it. */
export class Arena {
  private k: Kernels;
  private top = 0;
  readonly scratchIn: number;
  readonly scratchOut: number;
  readonly inBytes: number;
  readonly outBytes: number;
  private pool: Pool | null = null;
  /** Has one of native.c's jobs done, shared among the threads when there is enough to do. Only on a compiled kernel. */
  readonly job?: Share;
  /** Where a view lies, for a job. */
  readonly place: (v: ArrayBufferView) => number;
  /** Matmuls with fewer multiply-adds than this stay on one thread: waking workers costs more than it saves. */
  readonly minThreadWork: number;

  /** `threads` above 1 puts the memory in a SharedArrayBuffer and starts `threads - 1` workers for big matmuls. */
  constructor(o: { scratchInBytes?: number; scratchOutBytes?: number; threads?: number; minThreadWork?: number; native?: RowsKernel | null } = {}) {
    const threads = Math.max(1, Math.floor(o.threads ?? 1));
    this.minThreadWork = o.minThreadWork ?? 1 << 20;
    if (threads > 1) {
      const mem = new WebAssembly.Memory({ initial: 1, maximum: SHARED_PAGES, shared: true });
      const mod = new WebAssembly.Module(Buffer.from(KERNELS_WASM_SHARED, 'base64'));
      const e = new WebAssembly.Instance(mod, { env: { mem } }).exports as unknown as Kernels;
      this.k = { mem, matmul: e.matmul, matmul_rows: e.matmul_rows };
      this.pool = new Pool(mod, mem, threads - 1, o.native);
    } else {
      const e = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(KERNELS_WASM, 'base64'))).exports as unknown as Kernels;
      this.k = { mem: e.mem, matmul: e.matmul, matmul_rows: e.matmul_rows };
    }
    const { native } = o, job = native?.job;
    this.place = (v) => placeOf(native!, v);
    if (job) this.job = (kind, w, pieces, work) => {
      if (this.pool && work >= JOB_WORK) this.pool.job(kind, w, pieces);
      else job(kind, w[0], w[1] ?? 0, w[2] ?? 0, w[3] ?? 0, w[4] ?? 0, w[5] ?? 0, w[6] ?? 0, w[7] ?? 0, w[8] ?? 0, w[9] ?? 0, w[10] ?? 0, w[11] ?? 0, 0, pieces);
    };
    if (o.native) this.k = compiled(o.native, this.k.mem);
    this.inBytes = o.scratchInBytes ?? 8 << 20;
    this.outBytes = o.scratchOutBytes ?? 8 << 20;
    this.scratchIn = this.alloc(this.inBytes);
    this.scratchOut = this.alloc(this.outBytes);
  }

  get bytes() {
    return this.top;
  }

  get threads() {
    return this.pool?.size ?? 1;
  }

  /** Stop the workers. The arena still works afterwards, on one thread. */
  async close() {
    const p = this.pool;
    this.pool = null;
    await p?.close();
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
    if (this.pool && rows > 1 && rows * cols * t >= this.minThreadWork) this.pool.run(this.k, w, rows, cols, x, t, out);
    else this.k.matmul(w, rows, cols, x, t, out);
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

/** Several vectors of `n` numbers, one after the other in `x`: first evened out when there are weights `w` (y = w · x / sqrt(mean of x² + eps)),
 *  then made integers like `quantBatch`. */
export function narrow(a: Arena, x: Float64Array, n: number, w?: Float64Array, eps = 0): { y: Float64Array; x: QBatch } {
  const t = x.length / n, y = w ? new Float64Array(x.length) : x;
  if (a.job) {
    const q = new Int16Array(x.length), scale = new Float64Array(t);
    a.job(2, [a.place(x), w ? a.place(w) : 0, n, eps, w ? a.place(y) : 0, a.place(q), a.place(scale)], t, x.length * 16);
    return { y, x: { q, scale, t, n } };
  }
  const each = Array.from({ length: t }, (_, i) => x.subarray(i * n, (i + 1) * n));
  if (w) each.forEach((v, i) => y.set(evened(v, w, eps), i * n));
  return { y, x: quantBatch(Array.from({ length: t }, (_, i) => y.subarray(i * n, (i + 1) * n)), n) };
}

/** The middle of an expert for several words: silu(gate) · up, `n` numbers a word, made integers. */
export function middle(a: Arena, gate: Float64Array, up: Float64Array, n: number): QBatch {
  const t = gate.length / n;
  if (a.job) {
    const q = new Int16Array(gate.length), scale = new Float64Array(t);
    a.job(8, [a.place(gate), a.place(up), n, a.place(q), a.place(scale)], t, gate.length * 32);
    return { q, scale, t, n };
  }
  return quantBatch(Array.from({ length: t }, (_, k) => Float64Array.from({ length: n }, (_, i) => silu(gate[k * n + i]) * up[k * n + i])), n);
}

/** w · x / sqrt(mean of x² + eps). */
export function evened(x: Float64Array, w: Float64Array, eps: number): Float64Array {
  let ss = 0;
  for (let i = 0; i < x.length; i++) ss += x[i] * x[i];
  const k = 1 / Math.sqrt(ss / x.length + eps);
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = w[i] * (x[i] * k);
  return y;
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
    // Read where the kernel left it, before the next product writes there.
    const acc = useJs ? matmulJs(a, m, x, k0, t) : matmulWasm(a, m, x, k0, t);
    if (a.job && !useJs) {
      a.job(3, [a.place(acc), a.place(m.scale), m.rows, a.place(x.scale) + 8 * k0, a.place(out) + 8 * k0 * m.rows], t, t * m.rows);
      continue;
    }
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
  return a.i32(a.scratchOut, t * m.rows);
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
