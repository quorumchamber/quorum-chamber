// What looking back costs GLM-5.2's floor far into a conversation, with the model's index and without: a layer's whole
// attention on made-up numbers of the model's own shape, packed the way the real ones are. Experts are left out.
//   npx tsx devtools/glm-far-bench.ts [threads, default 4] [--wasm] [words, default 2000,10000,100000]
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, glmUpTo, reading, type FloorShape } from '../src/glm/floor.ts';
import { tokenBytes } from '../src/glm/live.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import type { Picked } from '../src/glm/seek.ts';
import { buildNative } from '../src/native.ts';

const [threads = 4] = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number), upTo = (process.argv.find((a) => /^\d+(,\d+)+$/.test(a)) ?? '2000,10000,100000').split(',').map(Number), native = process.argv.includes('--wasm') ? null : buildNative(join(tmpdir(), 'glm-past-bench'), console.log);
let h = 1;
const next = () => (h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296 - 0.5, some = (n: number, by: number) => Float32Array.from({ length: n }, () => next() * by);
const from = { vector: async (_: string, n: number) => some(n, 0.2).map((v) => 1 + v), rows: async (_: string, a: number, b: number, _r: number, cols: number) => some((b - a) * cols, 2 / Math.sqrt(cols)) };
const longest = Math.max(...upTo) + 8, far = glmUpTo(Math.max(longest, 2049)), all: FloorShape = { ...far, index: undefined }, mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
const on = await FloorThreads.open(threads, widest(far), Math.ceil((3 * floorBytes(far)) / far.layers), native), mats = packed(from, { shape: far, threads: on }), word = [Float64Array.from(some(far.hidden, 2))];
try {
  const own = await FloorLayer.read(from, 6, far, mats), next = await FloorLayer.read(from, 7, far, mats), plain = await FloorLayer.read(from, 7, all, mats), a = reading(far, longest, 6), b = reading(far, longest, 7);
  // What came before is made up too: writing it down word by word would take an hour.
  for (const { f32 } of [a.notes!, b.notes!, a.index!.keys]) for (let i = 0; i < f32.length; i++) f32[i] = ((Math.imul(i, 2654435761) >>> 0) / 4294967296 - 0.5) * 0.4;
  for (const at of upTo) {
    const took = { own: [] as number[], next: [] as number[], plain: [] as number[] }, time = (into: number[], go: () => void) => { const t = performance.now(); go(); into.push(performance.now() - t); };
    for (let i = 0; i < (at > 500_000 ? 5 : at > 50_000 ? 15 : 31); i++) {
      const picked: Picked = [null];
      a.count = b.count = at; time(took.own, () => own.attend(word, a, undefined, picked));
      time(took.next, () => next.attend(word, b, undefined, picked));
      b.count = at; time(took.plain, () => plain.attend(word, b));
    }
    const [x, y, z] = [took.own, took.next, took.plain].map(mid);
    console.log(`${threads} threads, word ${at.toLocaleString('en-US')}: with the index ${((21 * x + 57 * y) / 1000).toFixed(2)} s in all 78 layers (${x.toFixed(1)} ms where there is one, ${y.toFixed(1)} after it), looking at everything ${((78 * z) / 1000).toFixed(2)} s; ${((at * tokenBytes(far)) / 1e9).toFixed(1)} GB kept; load ${loadavg()[0].toFixed(1)}`);
  }
} finally { await on.close(); }
