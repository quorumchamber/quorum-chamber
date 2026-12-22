// What looking back costs GLM-5.2's floor: attention over the words so far, on made-up numbers of the model's own shape.
// Everything else a word needs is left out, so this is the part that grows with the conversation.
//   npx tsx devtools/glm-past-bench.ts [layers measured, default 2] [threads, default 1]
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { widest } from '../src/glm/packed.ts';
import { FloorLayer, GLM_FLOOR as s, reading, type Mat } from '../src/glm/floor.ts';

const measured = Number(process.argv[2] ?? 2), threads = Number(process.argv[3] ?? 1), q = s.nope + s.rope;
let h = 1;
const rand = () => ((h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296) * 2 - 1;
const noise = (n: number): Mat => { const y = Float64Array.from({ length: n }, rand); return { times: () => y.slice() }; };
const flat = (n: number) => new Float32Array(n).fill(1);
const parts: Record<string, Mat> = {
  q_a_proj: noise(s.qRank), q_b_proj: noise(s.heads * q), kv_a_proj_with_mqa: noise(s.kvRank + s.rope), kv_b_proj: noise(s.heads * (s.nope + s.value)),
  o_proj: noise(s.hidden), up_proj: noise(s.inter), gate_proj: noise(s.inter), down_proj: noise(s.hidden),
};
const from = { vector: async (_: string, n: number) => flat(n), rows: async (_: string, a: number, b: number, _r: number, cols: number) => new Float32Array((b - a) * cols) };
const layer = await FloorLayer.read(from, s.dense, s, async (name) => parts[name.split('.').at(-2)!]);
const x = Float64Array.from({ length: s.hidden }, rand), on = threads > 1 ? await FloorThreads.open(threads, widest()) : undefined, kept = Array.from({ length: measured }, () => reading(s, 2000, on));
for (const upTo of [100, 250, 500, 1000, 2000]) {
  while (kept[0].count < upTo - 4) for (const k of kept) layer.attend([x], k);
  const took: number[] = [];
  while (kept[0].count < upTo) { const at = performance.now(); for (const k of kept) layer.attend([x], k); took.push((performance.now() - at) / measured); }
  const ms = took.sort((a, b) => a - b)[took.length >> 1];
  console.log(`word ${upTo}: ${ms.toFixed(2)} ms a layer, ${((ms * s.layers) / 1000).toFixed(2)} s for all ${s.layers}; ${Math.round(process.memoryUsage().rss / 1e6)} MB in use`);
}
await on?.close();
