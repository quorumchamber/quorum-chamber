// How long one GLM-5.2-size seat call takes on this machine.
// The weights are made up here with GLM-5.2's shape, so nothing is downloaded and the answers mean nothing; the work is
// the same work. Prints ms per call on one core, then calls a second with several cores.
//   npx tsx devtools/glm-bench.ts [--cores 1,4,8] [--seconds 3]
import { availableParallelism, cpus, totalmem } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { quantBatch } from '../src/real/arena.ts';
import { GLM_EXPERT, SeatMemory, answer, packExpert, seatBytes, seatExpert, seatHash } from '../src/glm/q4.ts';

const flag = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const { hidden, inter } = GLM_EXPERT;
const fill = (n: number, seed: number, scale: number) => {
  const out = new Float32Array(n);
  let s = seed | 0;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const a = s >>> 8; s = (Math.imul(s, 1664525) + 1013904223) | 0; out[i] = ((a + (s >>> 8)) / 2 ** 24 - 1) * scale; }
  return out;
};
const input = (t: number, seed: number) => quantBatch(Array.from({ length: t }, (_, k) => fill(hidden, seed + k, 1)), hidden);

function load(blob: Uint8Array, seats: number) {
  const mem = new SeatMemory(16);
  // Several copies at different addresses, so a call reads memory the way a node full of seats does, not the cache.
  return { mem, held: Array.from({ length: seats }, () => seatExpert(mem, blob)) };
}
function run(blob: Uint8Array, seats: number, t: number, ms: number) {
  const { mem, held } = load(blob, seats), x = input(t, 7), took: number[] = [];
  answer(mem, held[0], x);
  const end = performance.now() + ms;
  for (let i = 0; performance.now() < end; i++) { const t0 = performance.now(); answer(mem, held[i % seats], x); took.push(performance.now() - t0); }
  took.sort((a, b) => a - b);
  return { calls: took.length * t, median: took[took.length >> 1], p95: took[Math.floor(took.length * 0.95)], ms: took.reduce((a, b) => a + b, 0) };
}

if (!isMainThread) {
  parentPort!.postMessage(run(workerData.blob, 8, 1, workerData.ms));
} else {
  const t0 = performance.now();
  const blob = new Uint8Array(new SharedArrayBuffer(seatBytes()));
  blob.set(packExpert(fill(inter * hidden, 1, 0.03), fill(inter * hidden, 2, 0.03), fill(hidden * inter, 3, 0.03)));
  console.log(`${cpus()[0].model}, ${availableParallelism()} cores, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}`);
  console.log(`one seat: ${blob.length.toLocaleString('en-US')} bytes, ${(3 * hidden * inter / 1e6).toFixed(1)}M weights, packed in ${((performance.now() - t0) / 1000).toFixed(1)}s, sha256 ${seatHash(blob).slice(0, 12)}`);
  const { mem, held } = load(blob, 1), x = input(1, 7);
  const same = Buffer.compare(Buffer.from(answer(mem, held[0], x).buffer), Buffer.from(answer(mem, held[0], x, true).buffer)) === 0;
  console.log(`kernel against plain JavaScript on a full-size seat: ${same ? 'identical' : 'DIFFERENT'}`);
  if (!same) process.exitCode = 1;
  const ms = Number(flag('seconds', '3')) * 1000;
  const one = run(blob, 24, 1, ms), eight = run(blob, 24, 8, ms);
  console.log(`one core, one token a call: ${one.median.toFixed(2)} ms median, ${one.p95.toFixed(2)} ms p95, ${(one.calls / one.ms * 1000).toFixed(0)} calls/s`);
  console.log(`one core, 8 tokens a call: ${(eight.median / 8).toFixed(2)} ms a token, ${(eight.calls / eight.ms * 1000).toFixed(0)} calls/s`);
  for (const n of flag('cores', '4,8').split(',').map(Number)) {
    const rs = await Promise.all(Array.from({ length: n }, () => new Promise<ReturnType<typeof run>>((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { blob, ms }, execArgv: process.execArgv }); w.once('message', ok); w.once('error', no); })));
    console.log(`${n} cores: ${rs.reduce((s, r) => s + r.calls / r.ms * 1000, 0).toFixed(0)} calls/s, ${(rs.reduce((s, r) => s + r.median, 0) / n).toFixed(2)} ms median`);
  }
}
