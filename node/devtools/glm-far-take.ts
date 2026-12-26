// A real run: token after token, 100,000 into a conversation, looks back through all 78 layers
// of GLM-5.2's floor, first where the model's index says and then at everything. Made-up numbers of the model's own shape, two
// layers' worth of them used in turn; experts are left out. Writes when each token was done.
//   npx tsx devtools/glm-far-take.ts <out.json> [threads, default 4] [words, default 100000]
import { writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, glmUpTo, reading, type FloorShape } from '../src/glm/floor.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { keepsIndex, type Picked } from '../src/glm/seek.ts';
import { buildNative } from '../src/native.ts';

const out = process.argv[2], [threads = 4, at = 100_000] = process.argv.slice(3).map(Number), native = buildNative(join(tmpdir(), 'quorum-kernels'));
let h = 1;
const next = () => (h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296 - 0.5, some = (n: number, by: number) => Float32Array.from({ length: n }, () => next() * by);
const from = { vector: async (_: string, n: number) => some(n, 0.2).map((v) => 1 + v), rows: async (_: string, a: number, b: number, _r: number, cols: number) => some((b - a) * cols, 2 / Math.sqrt(cols)) };
const far = glmUpTo(at + 64), all: FloorShape = { ...far, index: undefined };
const on = await FloorThreads.open(threads, widest(far), Math.ceil((3 * floorBytes(far)) / far.layers), native), mats = packed(from, { shape: far, threads: on, passes: on.bytes ? 'bytes' : 2 }), words = Array.from({ length: 64 }, () => [Float64Array.from(some(far.hidden, 2))]);
try {
  const own = await FloorLayer.read(from, 6, far, mats), after = await FloorLayer.read(from, 7, far, mats), plain = await FloorLayer.read(from, 7, all, mats), a = reading(far, at + 64, 6), b = reading(far, at + 64, 7);
  for (const { f32 } of [a.notes!, b.notes!, a.index!.keys]) for (let i = 0; i < f32.length; i++) f32[i] = next() * 0.4;
  const layers = Array.from({ length: far.layers }, (_, l) => keepsIndex(far, l)), picks: number[][] = [];
  const token = (i: number, index: boolean) => {
    const picked: Picked = [null], word = words[i % words.length];
    for (const has of layers) {
      a.count = b.count = at + i;
      if (!index) plain.attend(word, b); else if (has) own.attend(word, a, undefined, picked); else after.attend(word, b, undefined, picked);
    }
    if (index) picks.push([...picked[0]!]);
  };
  const run = (index: boolean, enough: (n: number, ms: number) => boolean) => { const done: number[] = [], t = performance.now(); do { token(done.length, index); done.push(performance.now() - t); } while (!enough(done.length, done.at(-1)!)); return done; };
  token(0, true); token(0, true); picks.length = 0;
  const everything = run(false, (n) => n === 1), index = run(true, (_, ms) => ms > everything[0]);
  writeFileSync(out, JSON.stringify({ at, threads, chip: cpus()[0].model, load: loadavg()[0], everything, index, picks }));
  console.log(`everything ${(everything[0] / 1000).toFixed(2)} s for one token; with the index ${index.length} tokens in ${(index.at(-1)! / 1000).toFixed(2)} s, ${(index.at(-1)! / index.length / 1000).toFixed(3)} s each; load ${loadavg()[0].toFixed(1)}`);
} finally { await on.close(); }
