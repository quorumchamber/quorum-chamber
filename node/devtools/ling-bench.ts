// How long Ling-3.0-tiny takes over a word on this machine, and where the time goes. The weights are made up here with the
// model's own sizes, so nothing is downloaded and the words mean nothing; the work is the same work.
//   npx tsx devtools/ling-bench.ts [--threads 4] [--words 40] [--prompt 256] [--talks 4] [--passes 1 | --bytes] [--wasm]
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { availableParallelism, cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { LING_FLOOR, expertOf, type Source } from '../src/glm/floor.ts';
import { SeatHall } from '../src/glm/hall.ts';
import { LiveGlm, talkBytes, tokenBytes } from '../src/glm/live.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { buildNative } from '../src/native.ts';

const flag = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const threads = flag('threads', 4), words = flag('words', 40), long = flag('prompt', 256), talks = flag('talks', 4), passes = process.argv.includes('--bytes') ? 'bytes' : flag('passes', 2) as 1 | 2;
const s = LING_FLOOR, expert = expertOf(s), count = (s.layers - s.dense) * s.experts, gb = (n: number) => (n / 1e9).toFixed(2);

const noise = new Float32Array(2 ** 24);
for (let i = 0, v = 7; i < noise.length; i++) { v = (Math.imul(v, 1664525) + 1013904223) | 0; const a = v >>> 8; v = (Math.imul(v, 1664525) + 1013904223) | 0; noise[i] = (a + (v >>> 8)) / 2 ** 24 - 1; }
const some = (name: string, n: number, scale: number) => { const out = new Float32Array(n), from = createHash('sha256').update(name).digest().readUInt32LE(0) % noise.length; for (let i = 0; i < n; i++) out[i] = noise[(from + i) & (noise.length - 1)] * scale; return out; };
const source: Source = {
  vector: async (name, n) => (/bias|A_log/.test(name) ? new Float32Array(n) : /conv1d/.test(name) ? some(name, n, 0.5) : new Float32Array(n).fill(1)),
  rows: async (name, a, b, _rows, cols) => some(`${name}.${a}`, (b - a) * cols, name.includes('embed') ? 1 : 1.2 / Math.sqrt(cols)),
};
const dir = join(tmpdir(), `ling-bench-${process.pid}`);
mkdirSync(dir, { recursive: true });
const t0 = performance.now(), one = expert.hidden * expert.inter, kinds = Array.from({ length: 4 }, (_, k) => packExpert(some(`g${k}`, one, 0.04), some(`u${k}`, one, 0.04), some(`d${k}`, one, 0.07), expert));
const floor = await FloorThreads.open(threads, widest(s), floorBytes(s, passes) + count * seatBytes(expert), process.argv.includes('--wasm') ? null : buildNative(dir, console.log)), hall = new SeatHall(floor, expert);
for (let k = 0; k < count; k++) hall.room(k).set(kinds[k % 4]);
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? NaN;
try {
  const live = await LiveGlm.open(source, { shape: s, mats: packed(source, { shape: s, passes, threads: floor }) });
  let seated = 0;
  const answer = async (seats: number[], x: Float64Array) => { const t = performance.now(); try { return await hall.answer(seats, x); } finally { seated += performance.now() - t; } };
  const pool = () => { const me = Keypair.generate(); return live.pool({ tab: me.publicKey, sign: () => new Uint8Array(64), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [], spare: answer }); };
  const say = async (tokens: number[], n: number) => { const ms: number[] = []; await live.say(tokens, n, pool(), (_t, i, took) => { ms.push(took); if (!i) seated = 0; }); return ms; };
  const prompt = Array.from({ length: long }, (_, i) => (i * 7919 + 11) % s.vocab);
  for (const end = performance.now() + 5000; performance.now() < end;) { await say(prompt.slice(0, 5), 12); await say(prompt.slice(0, 64), 1); }
  console.log(`${cpus()[0].model}, ${threads} threads, ${passes === 'bytes' ? 'a byte a weight' : passes === 1 ? 'packed once' : 'packed twice'}, load ${loadavg()[0].toFixed(0)}, built in ${((performance.now() - t0) / 1000).toFixed(0)}s; seats ${gb(count * seatBytes(expert))} GB of ${(seatBytes(expert) / 1e6).toFixed(2)} MB, floor ${gb(floorBytes(s, passes))} GB, a talk ${(talkBytes(s) / 1e6).toFixed(0)} MB and ${(tokenBytes(s) / 1e3).toFixed(0)} KB a word`);
  const ms = (await say(prompt.slice(0, 5), words)).slice(1), word = mid(ms);
  console.log(`a word: ${word.toFixed(1)} ms, ${(1000 / word).toFixed(1)} a second, ${(seated / ms.length).toFixed(1)} of it seats`);
  const reads: number[] = [];
  for (let i = 0; i < 3; i++) reads.push((await say(prompt, 1))[0]);
  console.log(`a prompt of ${long}: ${mid(reads).toFixed(0)} ms, ${((long * 1000) / mid(reads)).toFixed(0)} tokens a second`);
  const t = performance.now(), n = Math.ceil(words / 2);
  await Promise.all(Array.from({ length: talks }, (_, k) => say([k * 31 + 5, k + 9], n)));
  console.log(`${talks} conversations at once: ${((n * talks * 1000) / (performance.now() - t)).toFixed(1)} words a second between them`);
} finally { await floor.close(); rmSync(dir, { recursive: true, force: true }); }
