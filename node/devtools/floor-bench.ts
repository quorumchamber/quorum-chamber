// How fast the floor's products go here with 1, 2, 4, ... threads, on random matrices of GLM-5.2's own sizes.
//   npx tsx devtools/floor-bench.ts [most threads]
// A token reads each matrix once, so the matrices together have to be larger than the caches: 48 of them, two passes each.
import { availableParallelism } from 'node:os';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { floorBytes } from '../src/glm/packed.ts';
import { matrixBytes, packPasses } from '../src/glm/q4.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { quantBatch } from '../src/real/arena.ts';

const ROWS = 2048, COLS = 6144, COUNT = 48, most = Number(process.argv[2] ?? availableParallelism()), one = matrixBytes(ROWS, COLS);
const w = Float32Array.from({ length: ROWS * COLS }, (_, i) => Math.sin(i * 12.9898) * 0.02), blob = packPasses(w, ROWS, COLS, 2), parts = [blob.subarray(0, one), blob.subarray(one)], x = quantBatch(randomInputs(1, COLS, 1), COLS);
for (let n = 1; n <= most; n *= 2) {
  const t = await FloorThreads.open(n, COLS), times = Array.from({ length: COUNT }, () => t.place(parts, ROWS, COLS));
  times.forEach((f) => f(x));
  const at = performance.now();
  for (let go = 0; go < 5; go++) times.forEach((f) => f(x));
  const took = performance.now() - at, ms = took / (5 * COUNT), then = performance.now();
  t.pack(w, ROWS, COLS, 2);
  const rate = (ROWS * COLS) / (performance.now() - then) / 1000;
  console.log(`${n} threads: ${ms.toFixed(2)} ms a ${ROWS}x${COLS} matrix in two passes, ${((floorBytes() / (2 * one)) * ms / 1000).toFixed(2)} s for the ${(floorBytes() / 1e9).toFixed(1)} GB a token goes through; packing ${rate.toFixed(1)}M weights a second`);
  await t.close();
}
