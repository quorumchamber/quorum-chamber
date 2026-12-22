// Where a word's time goes on the live chamber's floor, on made-up weights of OLMoE's own shape. Nothing is downloaded.
//   npx tsx devtools/chamber-bench.ts [threads, default 4]
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Arena, matmul, quantBatch, type QMatrix } from '../src/real/arena.ts';
import { Rows } from '../src/real/past.ts';
import { forward, OLMOE as c, Session, type FloorW } from '../src/real/moe.ts';

const threads = Number(process.argv[2] ?? 4), hk = c.heads * c.headDim;
const a = new Arena({ threads });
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
const mid = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1];
const model = /model name\s*:\s*(.+)/.exec((() => { try { return readFileSync('/proc/cpuinfo', 'utf8'); } catch { return ''; } })())?.[1] ?? cpus()[0]?.model;
console.log(`${model}; ${cpus().length} cores seen; node ${process.version}; ${threads} threads`);

const x = quantBatch([Float64Array.from({ length: c.hidden }, (_, i) => Math.cos(i * 1.7))], c.hidden);
const all = [f.head, ...f.layers.flatMap((l) => [l.q, l.k, l.v, l.o])], sweep: number[] = [];
for (let go = 0; go < 12; go++) {
  const at = performance.now();
  for (const m of all) matmul(a, m, x);
  sweep.push(performance.now() - at);
}
console.log(`the ${all.length} products of one word: ${mid(sweep).toFixed(1)} ms, for ${(all.reduce((s, m) => s + m.rows * m.cols, 0) / 1e6).toFixed(0)} MB of weights`);

const nothing = new Float32Array(c.hidden), s = new Session(c);
for (const upTo of [50, 150, 300, 600, 1000]) {
  while (s.pos < upTo - 10) await forward(a, f, s, Array.from({ length: Math.min(64, upTo - 10 - s.pos) }, (_, i) => i + 5), async (_l, _x, jobs) => jobs.map(() => nothing));
  const took: number[] = [];
  while (s.pos < upTo) {
    const at = performance.now();
    await forward(a, f, s, [s.pos], async (_l, _x, jobs) => jobs.map(() => nothing));
    took.push(performance.now() - at);
  }
  console.log(`word ${upTo}: ${mid(took).toFixed(1)} ms on the floor, seats not counted`);
}
await a.close();
