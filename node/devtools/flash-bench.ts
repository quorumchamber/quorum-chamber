// How long GLM-4.7-Flash takes over a word on this machine, and where the time goes. The weights are made up here with the
// model's own sizes, so nothing is downloaded and the words mean nothing; the work is the same work. A few of its 46 expert
// layers are built and the rest are counted as more of the same.
//   npx tsx devtools/flash-bench.ts [--threads 8] [--layers 2] [--words 40] [--prompt 64] [--talks 4] [--apart] [--wasm]
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { FLASH_FLOOR, expertOf, type FloorShape, type Source } from '../src/glm/floor.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { SeatHall } from '../src/glm/hall.ts';
import { LiveGlm } from '../src/glm/live.ts';
import { buildNative } from '../src/native.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { seatFile } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';

const flag = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const threads = flag('threads', availableParallelism()), built = flag('layers', 2), words = flag('words', 40), long = flag('prompt', 64), talks = flag('talks', 4);
const shape: FloorShape = { ...FLASH_FLOOR, layers: FLASH_FLOOR.dense + built }, expert = expertOf(shape), count = built * shape.experts;

const seedOf = (name: string) => createHash('sha256').update(name).digest().readInt32LE(0) | 1;
/** One stretch of made-up numbers, reused from a different place for every matrix, so making them takes no time worth counting. */
const noise = new Float32Array(2 ** 24);
for (let i = 0, s = 7; i < noise.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const a = s >>> 8; s = (Math.imul(s, 1664525) + 1013904223) | 0; noise[i] = (a + (s >>> 8)) / 2 ** 24 - 1; }
const some = (name: string, n: number, scale: number) => { const out = new Float32Array(n), from = (seedOf(name) >>> 0) % noise.length; for (let i = 0; i < n; i++) out[i] = noise[(from + i) & (noise.length - 1)] * scale; return out; };
const source: Source = {
  vector: async (name, n) => (name.endsWith('bias') ? new Float32Array(n) : new Float32Array(n).fill(1)),
  rows: async (name, a, b, _rows, cols) => some(`${name}.${a}`, (b - a) * cols, name.includes('embed') ? 1 : 1.2 / Math.sqrt(cols)),
};

const dir = join(tmpdir(), `flash-bench-${process.pid}`), seats = join(dir, 'seats');
mkdirSync(seats, { recursive: true });
const t0 = performance.now(), one = expert.hidden * expert.inter;
const kinds = Array.from({ length: 4 }, (_, k) => packExpert(some(`g${k}`, one, 0.03), some(`u${k}`, one, 0.03), some(`d${k}`, one, 0.03), expert));
const leaves = Array.from({ length: count }, (_, s) => { writeFileSync(seatFile(seats, s), kinds[s % 4]); return leafHash(s, kinds[s % 4]); });
const spare = new SpareSeats({ dir: seats, prints: Buffer.concat(leaves), root: merkleRoot(leaves), room: Math.max(count, threads * Math.ceil(count / threads)) * seatBytes(expert), threads, shape: expert });
/** `--wasm`: without the kernel compiled for this chip. */
const native = process.argv.includes('--wasm') ? null : buildNative(dir, console.log);
const floor = await FloorThreads.open(threads, widest(shape), floorBytes(shape) + count * seatBytes(expert), native);
/** `--apart`: seats on threads of their own, a seat each, the way they are when they don't all fit in memory. */
const hall = process.argv.includes('--apart') ? null : new SeatHall(floor, expert);
if (hall) for (let s = 0; s < count; s++) hall.room(s).set(kinds[s % 4]);
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? NaN;
try {
  const live = await LiveGlm.open(source, { shape, mats: packed(source, { shape, threads: floor, passes: floor.bytes ? 'bytes' : 2 }) });
  /** When each layer asked its seats, so one expert layer is timed on its own: from its question to the next layer's. */
  let last = { layer: -1, at: 0 }, layers: number[] = [], seated: number[] = [];
  const answer = async (seats: number[], x: Float64Array) => {
    const layer = Math.floor(seats[0] / shape.experts), t = performance.now();
    if (layer !== last.layer) { if (layer === last.layer + 1) layers.push(t - last.at); last = { layer, at: t }; }
    try { return await (hall ?? spare).answer(seats, x); } finally { seated.push(performance.now() - t); }
  };
  const pool = () => { const me = Keypair.generate(); return live.pool({ tab: me.publicKey, sign: () => new Uint8Array(64), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [], spare: answer }); };
  const say = async (tokens: number[], n: number, only = false) => { const ms: number[] = []; await live.say(tokens, n, pool(), (_t, i, took) => { ms.push(took); if (!i && !only) { layers = []; seated = []; } }); return ms; };
  const prompt = Array.from({ length: long }, (_, i) => (i * 7919 + 11) % shape.vocab), more = FLASH_FLOOR.layers - shape.layers;
  if (!hall) for (let l = 0; l < built; l++) await spare.answer(Array.from({ length: shape.experts }, (_, e) => l * shape.experts + e), new Float64Array(shape.hidden).fill(0.5)); // every seat in memory
  for (const end = performance.now() + 6000; performance.now() < end;) { await say(prompt.slice(0, 5), 20); await say(prompt, 1); } // V8 takes a few hundred rounds to translate all of this properly
  console.log(`${cpus()[0].model}, ${availableParallelism()} cores, ${threads} threads${hall ? '' : ', seats apart'}, Node ${process.version}, load ${loadavg()[0].toFixed(0)}; ${count} seats built in ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  const word = mid((await say(prompt.slice(0, 5), words)).slice(1)), layer = mid(layers), full = word + more * layer;
  console.log(`a word: ${full.toFixed(0)} ms, ${(1000 / full).toFixed(1)} a second. An expert layer ${layer.toFixed(2)} ms, ${mid(seated).toFixed(2)} of it waiting for its 4 seats; choosing the word ${(await headMs(live, shape)).toFixed(1)}`);
  layers = [];
  const reads: number[] = [];
  for (let i = 0; i < 5; i++) reads.push((await say(prompt, 1, true))[0]);
  const read = mid(reads) + more * mid(layers);
  console.log(`a prompt of ${long}: ${read.toFixed(0)} ms, ${((long * 1000) / read).toFixed(0)} tokens a second`);
  if (talks > 1) {
    layers = [];
    const t = performance.now(), n = Math.ceil(words / 2);
    await Promise.all(Array.from({ length: talks }, (_, k) => say([k * 31 + 5, k + 9], n)));
    // Conversations share the machine, so a layer's time is what they take between them.
    const each = (performance.now() - t) / (n * talks), rest = word - built * layer, all = each + (more * Math.max(0, each - rest)) / built;
    console.log(`${talks} conversations at once: ${(1000 / all).toFixed(1)} words a second between them`);
  }
} finally { await Promise.all([spare.close(), floor.close()]); rmSync(dir, { recursive: true, force: true }); }

/** Choosing the next word from a finished vector: the output head and the pick. */
async function headMs(live: LiveGlm, s: FloorShape) {
  const me = live as unknown as { from: Source; head: Parameters<typeof import('../src/glm/floor.ts').nextToken>[4] }, { nextToken, chances, HEAD_STEP } = await import('../src/glm/floor.ts'), took: number[] = [];
  for (let i = 0; i < 7; i++) { const t = performance.now(); (await nextToken(me.from, [Float64Array.from({ length: s.hidden }, (_, k) => Math.sin(k + i))], s, HEAD_STEP, me.head)).map((l) => chances(l, 1)[0]); took.push(performance.now() - t); }
  return took.sort((a, b) => a - b)[3];
}
