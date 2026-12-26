// How fast words look back at the ones before them: 64 at once, on made-up keys of OLMoE's shape. Nothing is downloaded.
//   npx tsx devtools/look-bench.ts [threads, default 4]
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNative, loadNative } from '../src/native.ts';
import { Arena } from '../src/real/arena.ts';
import { Past, pastOn } from '../src/real/past.ts';

const threads = Number(process.argv[2]) || 4, WORDS = 64, LAYERS = 4, c = { layers: LAYERS, heads: 16, headDim: 128, maxCtx: 4096 }, wide = c.heads * c.headDim;
const kernel = loadNative(buildNative(join(tmpdir(), 'chamber-bench'), console.log)!);
pastOn(kernel);
const a = new Arena({ threads, native: kernel }), past = new Past(c), made = (n: number) => Float64Array.from({ length: n }, (_, i) => Math.fround(Math.sin(i * 1.3 + n)));
for (let l = 0; l < LAYERS; l++) for (let at = 0; at < c.maxCtx; at += WORDS) past.putAll(l, at, made(WORDS * wide), made(WORDS * wide), a.job);
const queries = made(WORDS * wide);
for (const count of [300, 700, 1500, 3400]) {
  let best = Infinity;
  for (let r = 0; r < 6; r++) {
    const at = performance.now();
    for (let l = 0; l < LAYERS; l++) past.attendAll(l, queries, count, 1 / Math.sqrt(c.headDim), a.job);
    best = Math.min(best, (performance.now() - at) / LAYERS);
  }
  console.log(`${count} words back: ${best.toFixed(2)} ms a layer, ${((WORDS * count * 2 * wide) / best / 1e6 / threads).toFixed(1)} billion products a second and thread`);
}
await a.close();
