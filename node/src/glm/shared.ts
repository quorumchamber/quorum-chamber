// Weights in one copy that every thread reads. A block is one WebAssembly memory of up to 2 GiB that all threads share;
// each thread runs the kernel on it from an instance of its own, and has a strip at the start for its inputs and its sums.
import { loadNative, type Native } from '../native.ts';
import { bytesJs, keptBytes, rowsOf } from './pack8.ts';
import { BLOCK, BLOCK_BYTES, kernel, TOGETHER, type Kernel } from './q4.ts';
import { Q4_DOT_SHARED_WASM, Q4_SHARED_WASM } from './q4.shared.ts';

const PAGE = 65536, LINE = 64;
export { TOGETHER };
/** A block nobody said how much would go into. */
const SMALL = 32 * 2 ** 20;
const lined = (n: number) => Math.ceil(n / LINE) * LINE;
/** One thread's strip: `TOGETHER` inputs, what the kernel takes off again for each, and two sets of sums. */
const strip = (widest: number) => ({ x: 0, fix: lined(TOGETHER * widest * 2), out: lined(TOGETHER * widest * 2) + lined((TOGETHER * widest * 16) / BLOCK), bytes: lined(TOGETHER * widest * 2) + lined((TOGETHER * widest * 16) / BLOCK) + lined(TOGETHER * widest * 8) });

/** Where something is: which block, and how far in. */
export type Place = { block: number; at: number };

/** Hands out places in the blocks. Only the thread that starts the others has this. */
export class SharedWeights {
  readonly blocks: WebAssembly.Memory[] = [];
  private top = 0;
  private left: number;
  /** `expect`: the bytes that will be asked for in all, if that is known. `onBlock` hears of every new block. */
  constructor(private readonly threads: number, private readonly widest: number, expect: number, private readonly onBlock: (m: WebAssembly.Memory) => void) { this.left = expect; }

  room(bytes: number): Place {
    const last = this.blocks.at(-1), at = lined(this.top);
    if (!last || at + bytes > last.buffer.byteLength) return this.open(bytes);
    this.top = at + bytes; this.left -= bytes;
    return { block: this.blocks.length - 1, at };
  }

  private open(bytes: number): Place {
    const at = this.threads * strip(this.widest).bytes, most = BLOCK_BYTES;
    if (at + bytes > most) throw new Error(`${bytes} bytes don't fit in one block of memory`);
    // What is left to come, with a line's room to spare for each of the pieces.
    const pages = Math.ceil(Math.min(most, at + Math.max(bytes, this.left + this.left / 256, this.blocks.length ? SMALL * 4 : SMALL)) / PAGE);
    const mem = new WebAssembly.Memory({ initial: pages, maximum: pages, shared: true });
    this.blocks.push(mem);
    this.onBlock(mem);
    this.top = at + bytes; this.left -= bytes;
    return { block: this.blocks.length - 1, at };
  }

  bytes({ block, at }: Place, n: number) { return new Uint8Array(this.blocks[block].buffer, at, n); }
}

type Exports = {
  matmul: (w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix?: number, pairs?: number) => void;
  split?: (x: number, blocks: number, fix: number) => void;
};
let compiled: { kind: Kernel; module: WebAssembly.Module } | undefined;
function kernelModule() {
  const kind = kernel();
  return (compiled ??= { kind, module: new WebAssembly.Module(Buffer.from(kind === 'plain' ? Q4_SHARED_WASM : Q4_DOT_SHARED_WASM, 'base64')) });
}

/** One thread's hands in the blocks. */
export class Hands {
  private readonly on: { e: Exports; buffer: ArrayBufferLike; ints: Int16Array; base: number }[] = [];
  private readonly native: Native | null;
  private readonly strip: ReturnType<typeof strip>;
  private readonly base: number;
  private readonly pairs: number;
  /** `native`: the kernel compiled for this machine's chip, if there is one. */
  constructor(thread: number, widest: number, native?: string | null) {
    this.native = native ? loadNative(native) : null;
    this.strip = strip(widest);
    this.base = thread * this.strip.bytes;
    this.pairs = kernelModule().kind === 'pairs' ? 1 : 0;
  }

  add(mem: WebAssembly.Memory) {
    this.on.push({ e: new WebAssembly.Instance(kernelModule().module, { env: { mem } }).exports as unknown as Exports, buffer: mem.buffer, ints: new Int16Array(mem.buffer, 0, mem.buffer.byteLength >> 1), base: this.native?.at(new Uint8Array(mem.buffer)) ?? 0 });
  }

  /** Lays `t` vectors of `cols` integers out for the kernel in this block; `from[k]` is where in `q` the k-th starts. */
  take(block: number, q: Int16Array, from: ArrayLike<number>, t: number, cols: number) {
    const { e, ints, base } = this.on[block], x = this.base + this.strip.x, fix = this.base + this.strip.fix;
    for (let k = 0; k < t; k++) ints.set(q.subarray(from[k], from[k] + cols), (x >> 1) + k * cols);
    if (this.native) this.native.take(base, x, t, cols, fix);
    else e.split?.(x, (t * cols) / BLOCK, fix);
  }

  /** Exact sums of rows a up to b of the packed matrix at `at`, for the vectors taken last: [vector][row]. `half` 1 leaves the sums of half 0 alone. */
  sums(block: number, at: number, rows: number, cols: number, a: number, b: number, t: number, half: 0 | 1 = 0): Float64Array {
    const { e, buffer, base } = this.on[block], n = b - a, out = this.base + this.strip.out + half * t * n * 8;
    const w = at + (a * cols) / 2, s = at + (rows * cols) / 2 + (a * cols * 2) / BLOCK, x = this.base + this.strip.x, fix = this.base + this.strip.fix;
    if (this.native) this.native.matmul(base, w, s, n, cols, x, t, out, fix);
    else e.matmul(w, s, n, cols, x, t, out, fix, this.pairs);
    return new Float64Array(buffer, out, t * n);
  }

  /** The same where the matrix has a byte a weight; `q` is what was taken last. */
  bytes(block: number, at: number, rows: number, cols: number, a: number, b: number, q: Int16Array, t: number): { sums: Float64Array; unit: Float32Array } {
    const { buffer, base } = this.on[block], n = b - a, out = this.base + this.strip.out, whole = new Uint8Array(buffer, at, keptBytes(rows, cols, 'bytes')), [w, s, u] = rowsOf(whole, rows, cols, a, b, true);
    const unit = new Float32Array(n);
    new Uint8Array(unit.buffer).set(u);
    if (!this.native) return { sums: bytesJs(w, s, n, cols, q, t), unit };
    this.native.bytes(base, w.byteOffset, s.byteOffset, n, cols, this.base + this.strip.x, t, out, this.base + this.strip.fix);
    return { sums: new Float64Array(buffer, out, t * n), unit };
  }

  /** The units of rows a up to b of a packed matrix. */
  units(block: number, at: number, rows: number, cols: number, a: number, b: number): Float32Array {
    const { buffer } = this.on[block], from = at + (rows * cols) / 2 + (rows * cols * 2) / BLOCK + a * 4;
    if (from % 4 === 0) return new Float32Array(buffer, from, b - a);
    const own = new Float32Array(b - a);
    new Uint8Array(own.buffer).set(new Uint8Array(buffer, from, (b - a) * 4));
    return own;
  }
}
