// The live chamber's floor with made-up weights of OLMoE's own shape, for the benches. Nothing is downloaded.
import type { RowsKernel } from '../src/real/arena.ts';
import { Arena, type QMatrix } from '../src/real/arena.ts';
import { OLMOE as c, type FloorW } from '../src/real/moe.ts';
import { Rows } from '../src/real/past.ts';

export function madeFloor(threads: number, native: RowsKernel | null): { a: Arena; f: FloorW } {
  const hk = c.heads * c.headDim;
  const a = new Arena({ threads, native });
  a.reserve(2 * c.vocab * c.hidden + c.layers * 4 * hk * c.hidden + (1 << 20));
  let h = 1;
  const made = (rows: number, cols: number): QMatrix => {
    const ptr = a.alloc(rows * cols), w = a.i8(ptr, rows * cols);
    for (let i = 0; i < w.length; i++) w[i] = ((h = Math.imul(h, 1103515245) + 12345) >>> 16) % 255 - 127;
    return { ptr, rows, cols, scale: new Float64Array(rows).fill(1 / (127 * Math.sqrt(cols))) };
  };
  const ones = (n: number) => new Float64Array(n).fill(1);
  const f: FloorW = {
    c, embed: made(c.vocab, c.hidden), head: made(c.vocab, c.hidden), norm: ones(c.hidden),
    layers: Array.from({ length: c.layers }, () => ({
      inNorm: ones(c.hidden), postNorm: ones(c.hidden), q: made(hk, c.hidden), k: made(hk, c.hidden), v: made(hk, c.hidden), o: made(c.hidden, hk),
      qNorm: ones(hk), kNorm: ones(hk),
    })),
    routers: new Rows(Array.from({ length: c.layers }, () => Float64Array.from({ length: c.experts * c.hidden }, (_, i) => Math.fround(Math.sin(i) / 45))), c.experts, c.hidden),
    invFreq: Float64Array.from({ length: c.headDim / 2 }, (_, i) => 1 / Math.pow(c.theta, (2 * i) / c.headDim)),
  };
  return { a, f };
}
