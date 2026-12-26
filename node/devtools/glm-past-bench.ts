// What looking back costs GLM-5.2's floor: a layer's whole attention, on made-up numbers of the model's own shape, packed the
// way the real ones are. Experts are left out, so this is the part that grows with the conversation.
//   npx tsx devtools/glm-past-bench.ts [threads, default 1,4,8] [--wasm] [--read] [--four]
// `--four` keeps the matrices packed twice at four bits, as they were before pack8.ts.
// `--read` times a question read 32 words at a time instead of one word after 1,000 and 2,000 others.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, GLM_FLOOR as s, reading } from '../src/glm/floor.ts';
import { tokenBytes } from '../src/glm/live.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { buildNative } from '../src/native.ts';

const crews = (process.argv[2]?.match(/^[\d,]+$/)?.[0] ?? '1,4,8').split(',').map(Number), native = process.argv.includes('--wasm') ? null : buildNative(join(tmpdir(), 'glm-past-bench'), console.log);
let h = 1;
const some = (n: number, by: number) => Float32Array.from({ length: n }, () => ((h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296 - 0.5) * by);
const from = { vector: async (_: string, n: number) => some(n, 0.2).map((v) => 1 + v), rows: async (_: string, a: number, b: number, _r: number, cols: number) => some((b - a) * cols, 2 / Math.sqrt(cols)) };
const words = Array.from({ length: 32 }, () => Float64Array.from(some(s.hidden, 2))), mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
console.log(`${(tokenBytes(s) / 1e3).toFixed(0)} KB kept for a word in all ${s.layers} layers`);
for (const threads of crews) {
  const on = await FloorThreads.open(threads, widest(s), Math.ceil(floorBytes(s) / s.layers), native), layer = await FloorLayer.read(from, s.dense, s, packed(from, { shape: s, threads: on, passes: on.bytes && !process.argv.includes('--four') ? 'bytes' : 2 })), kept = reading(s, 2048);
  try {
    const read = () => { const at = performance.now(); layer.attend(words, kept); return performance.now() - at; };
    while (kept.count < 128) read();
    if (process.argv.includes('--read')) {
      kept.count = 0;
      let all = 0;
      while (kept.count < 2048) { all += read(); if ([256, 1024, 2048].includes(kept.count)) console.log(`${threads} threads, a question of ${kept.count} words: ${((all * s.layers) / 1000).toFixed(1)} s in all ${s.layers} layers`); }
      continue;
    }
    for (const upTo of [100, 1000, 2000]) {
      while (kept.count < upTo) read();
      const took = Array.from({ length: 41 }, () => { kept.count = upTo; const at = performance.now(); layer.attend([words[0]], kept); return performance.now() - at; }), ms = mid(took);
      console.log(`${threads} threads, word ${upTo}: ${ms.toFixed(2)} ms a layer, ${((ms * s.layers) / 1000).toFixed(3)} s in all ${s.layers}`);
    }
  } finally { await on.close(); }
}
