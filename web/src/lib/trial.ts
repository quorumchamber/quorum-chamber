// The arithmetic of one GLM-5.2 seat, for a browser tab: node/src/glm/q4.ts with what a page can't have taken out.
// The weights are made up here from a fixed seed, in GLM-5.2's exact shape, so nothing is downloaded and every computer
// should give the same bytes. node/test/web-trial.test.ts holds this file and the node's own code together. glmTab.ts puts
// real seats of a smaller GLM through the same arithmetic.
import { silu } from './exp.ts';
import { Q4_DOT_WASM, Q4_WASM } from './q4.wasm.ts';

export const HIDDEN = 6144, INTER = 2048;
const BLOCK = 64, PAGE = 65536, ACT_MAX = 2047;
export const matrixBytes = (rows: number, cols: number) => (rows * cols) / 2 + (rows * cols * 2) / BLOCK + rows * 4;
export const SEAT_BYTES = 2 * matrixBytes(INTER, HIDDEN) + matrixBytes(HIDDEN, INTER);

/** First bytes of the SHA-256 of the made-up seat's answer to the made-up input, as the node computes it. */
export const RIGHT = '4e024adbaa75';

export const KERNELS = ['dot', 'pairs', 'plain'] as const;
export type Kernel = (typeof KERNELS)[number];
type Exports = {
  mem: WebAssembly.Memory;
  matmul: (w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix?: number, pairs?: number) => void;
  split?: (x: number, blocks: number, fix: number) => void;
};

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A browser without relaxed SIMD runs the plain kernel, which gives the same bytes. */
export const runnable = (): Kernel[] => (WebAssembly.validate(bytes(Q4_DOT_WASM)) ? [...KERNELS] : ['plain']);

/** A seat's packed bytes out of nowhere: any 4-bit weights, block scales and row units a real one could have. */
export function madeUpSeat(): Uint8Array {
  const out = new Uint8Array(SEAT_BYTES), view = new DataView(out.buffer);
  const pair = Uint8Array.from({ length: 225 }, (_, i) => (((i % 15) - 7) & 15) | ((((i / 15) | 0) - 7) & 15) << 4);
  let s = 52, at = 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 8;
  for (const [rows, cols] of [[INTER, HIDDEN], [INTER, HIDDEN], [HIDDEN, INTER]]) {
    for (const end = at + (rows * cols) / 2; at < end; at++) out[at] = pair[next() % 225];
    for (const end = at + (rows * cols * 2) / BLOCK; at < end; at += 2) view.setUint16(at, 20_000 + (next() % 45_536), true);
    for (const end = at + rows * 4; at < end; at += 4) view.setFloat32(at, (4 + (next() % 1024) / 256) * 1e-8, true);
  }
  return out;
}

/** What a floor would send: 6,144 numbers. */
export function madeUpInput(): Float32Array {
  let s = 744;
  return Float32Array.from({ length: HIDDEN }, () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 8) / 2 ** 23 - 1);
}

type Matrix = { w: number; s: number; unit: Float32Array; rows: number; cols: number };
export type Held = { gate: Matrix; up: Matrix; down: Matrix };

/** Twelve-bit integers and one scale, the width the kernel's exact sums are built for. */
export function squeeze(x: ArrayLike<number>): { q: Int16Array; scale: number } {
  const q = new Int16Array(x.length);
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  const scale = m / ACT_MAX;
  if (scale > 0) for (let i = 0; i < x.length; i++) q[i] = Math.max(-ACT_MAX, Math.min(ACT_MAX, Math.round(x[i] / scale)));
  return { q, scale };
}

export class TrialSeat {
  private readonly e: Exports;
  private top = 0;
  private readonly inPtr: number;
  private readonly fixPtr: number;
  private readonly outPtr: number;

  /** `runs` may change between 'dot' and 'pairs' later: they are two ways through one module and read the same memory. */
  constructor(public runs: Kernel, readonly hidden = HIDDEN, readonly inter = INTER) {
    this.e = new WebAssembly.Instance(new WebAssembly.Module(bytes(runs === 'plain' ? Q4_WASM : Q4_DOT_WASM))).exports as unknown as Exports;
    const wide = Math.max(hidden, inter);
    this.inPtr = this.alloc(wide * 2);
    this.fixPtr = this.alloc((wide * 16) / BLOCK);
    this.outPtr = this.alloc(wide * 8);
  }

  private alloc(n: number): number {
    const at = Math.ceil(this.top / 16) * 16, have = this.e.mem.buffer.byteLength;
    if (at + n > have) this.e.mem.grow(Math.ceil((at + n - have) / PAGE));
    this.top = at + n;
    return at;
  }

  hold(blob: Uint8Array): Held {
    let at = 0;
    const put = (rows: number, cols: number): Matrix => {
      const nw = (rows * cols) / 2, ns = (rows * cols * 2) / BLOCK, w = this.alloc(nw), s = this.alloc(ns), unit = new Float32Array(rows), mem = new Uint8Array(this.e.mem.buffer);
      mem.set(blob.subarray(at, at + nw), w);
      mem.set(blob.subarray(at + nw, at + nw + ns), s);
      new Uint8Array(unit.buffer).set(blob.subarray(at + nw + ns, at + nw + ns + rows * 4));
      at += matrixBytes(rows, cols);
      return { w, s, unit, rows, cols };
    };
    const { hidden, inter } = this;
    return { gate: put(inter, hidden), up: put(inter, hidden), down: put(hidden, inter) };
  }

  private times(m: Matrix, x: { q: Int16Array; scale: number }): Float64Array {
    new Int16Array(this.e.mem.buffer, this.inPtr, m.cols).set(x.q);
    this.e.split?.(this.inPtr, m.cols / BLOCK, this.fixPtr);
    this.e.matmul(m.w, m.s, m.rows, m.cols, this.inPtr, 1, this.outPtr, this.fixPtr, this.runs === 'pairs' ? 1 : 0);
    const sums = new Float64Array(this.e.mem.buffer, this.outPtr, m.rows), out = new Float64Array(m.rows);
    for (let r = 0; r < m.rows; r++) out[r] = sums[r] * m.unit[r] * x.scale;
    return out;
  }

  /** One call: 6,144 numbers in, 6,144 numbers out. */
  answer = (h: Held, input: ArrayLike<number>, limit?: number): Float32Array => this.work(h, squeeze(input), limit);

  /** The same, for a vector that already came as twelve-bit integers. Some models cut what a neuron opens and carries off at a `limit`. */
  work(h: Held, x: { q: Int16Array; scale: number }, limit = Infinity): Float32Array {
    const g = this.times(h.gate, x), u = this.times(h.up, x), mid = new Float64Array(this.inter);
    for (let i = 0; i < mid.length; i++) mid[i] = Math.min(limit, silu(g[i])) * Math.max(-limit, Math.min(limit, u[i]));
    return Float32Array.from(this.times(h.down, squeeze(mid)));
  }
}

export async function print(a: Float32Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice()));
  return Array.from(h.subarray(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}
