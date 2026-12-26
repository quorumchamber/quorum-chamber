// Somebody's answer while a long text of somebody else's is being read, on made-up weights of OLMoE's own shape: how fast each goes,
// by how the text is cut. Nothing is downloaded.
//   npx tsx devtools/beside-bench.ts [threads, default 4] [words read before, default 1500]
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNative, loadNative } from '../src/native.ts';
import { OLMOE as c, prefill, Session, Together } from '../src/real/moe.ts';
import { pastOn } from '../src/real/past.ts';
import { madeFloor } from './made-floor.ts';

const [threads = 4, had = 1500] = process.argv.slice(2).map(Number), native = loadNative(buildNative(join(tmpdir(), 'chamber-bench'), console.log)!), WORDS = 40;
pastOn(native);
const { a, f } = madeFloor(threads, native), together = new Together(a, f), nothing = new Float32Array(c.hidden), free = new Float64Array(6);
/** Six machines that take their calls one after the other: 1 ms on the way, then 0.1 ms a call. */
const seats = async (_l: number, _x: unknown, jobs: { seat: number }[]) => {
  const n = new Float64Array(6);
  for (const j of jobs) n[j.seat % 6]++;
  let end = 0;
  for (let m = 0; m < 6; m++) end = Math.max(end, free[m] = Math.max(free[m], performance.now()) + n[m] * 0.1);
  await new Promise((r) => setTimeout(r, end + 1 - performance.now()));
  return jobs.map(() => nothing);
};
const ids = (n: number) => Array.from({ length: n }, (_, i) => (i * 7) % 5000), base = new Session(c, undefined, 4096), talk = new Session(c);
await prefill(a, f, base, ids(had), seats);
await prefill(a, f, talk, ids(100), seats);
const write = async () => { const at = performance.now(); for (let i = 0; i < WORDS; i++) await together.forward(talk, [i], seats, true); talk.truncate(100); return (WORDS * 1000) / (performance.now() - at); };
console.log(`alone: ${(await write()).toFixed(1)} words a second`);
for (const [chunk, under] of [[64, 4], [16, 1], [8, 2], [8, 1], [4, 2], [4, 1]]) {
  const s = base.copy();
  let stop = false;
  const at = performance.now(), read = prefill(a, f, s, ids(4000 - had), seats, 64, undefined, () => stop, () => ({ chunk, under })), words = await write();
  stop = true;
  await read;
  console.log(`beside a text read ${String(chunk).padStart(2)} words at a time, ${under} under way: ${words.toFixed(1)} words a second, and ${(((s.pos - had) * 1000) / (performance.now() - at)).toFixed(0)} read`);
}
await a.close();
