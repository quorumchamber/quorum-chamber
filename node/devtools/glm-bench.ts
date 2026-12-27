// How long one GLM-5.2-size seat call takes on this machine.
// The weights are made up here with GLM-5.2's shape, so nothing is downloaded and the answers mean nothing; the work is
// the same work. Prints ms per call on one core, then calls a second with several cores.
//   npx tsx devtools/glm-bench.ts [--cores 1,4,8] [--seconds 3]
//   npx tsx devtools/glm-bench.ts --chip [--cores 1,4] [--seconds 2] [--rounds 3]   # WebAssembly against the kernel compiled for this chip, taking turns
import { availableParallelism, cpus, totalmem } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { leafHash, merkleProof, merkleRoot } from '../src/model/merkle.ts';
import { GlmRuntime, encodeInput, vectorBytes } from '../src/glm/runtime.ts';
import { Seat } from '../src/seat/server.ts';
import { quantBatch } from '../src/real/arena.ts';
import { GLM_EXPERT, KERNELS, SeatMemory, answer, kernel, packExpert, seatBytes, seatExpert, type Kernel, type SeatChip } from '../src/glm/q4.ts';
import { buildSeatChip } from '../src/glm/seat-chip.ts';

const flag = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const { hidden, inter } = GLM_EXPERT;
const fill = (n: number, seed: number, scale: number) => {
  const out = new Float32Array(n);
  let s = seed | 0;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const a = s >>> 8; s = (Math.imul(s, 1664525) + 1013904223) | 0; out[i] = ((a + (s >>> 8)) / 2 ** 24 - 1) * scale; }
  return out;
};
const input = (t: number, seed: number) => quantBatch(Array.from({ length: t }, (_, k) => fill(hidden, seed + k, 1)), hidden);

function load(blob: Uint8Array, seats: number, k?: Kernel, chip: SeatChip | null = null) {
  const mem = new SeatMemory(16, GLM_EXPERT, k, chip);
  // Several copies at different addresses, so a call reads memory the way a node full of seats does, not the cache.
  return { mem, held: Array.from({ length: seats }, () => seatExpert(mem, blob)) };
}
function run(blob: Uint8Array, seats: number, t: number, ms: number, k?: Kernel, chip: SeatChip | null = null) {
  const { mem, held } = load(blob, seats, k, chip), x = input(t, 7), took: number[] = [];
  answer(mem, held[0], x);
  const end = performance.now() + ms;
  for (let i = 0; performance.now() < end; i++) { const t0 = performance.now(); answer(mem, held[i % seats], x); took.push(performance.now() - t0); }
  took.sort((a, b) => a - b);
  return { calls: took.length * t, median: took[took.length >> 1], p95: took[Math.floor(took.length * 0.95)], ms: took.reduce((a, b) => a + b, 0) };
}

if (!isMainThread) {
  parentPort!.postMessage(run(workerData.blob, 8, workerData.t ?? 1, workerData.ms, undefined, workerData.chipIn ? buildSeatChip(workerData.chipIn) : null));
} else {
  const t0 = performance.now();
  const blob = new Uint8Array(new SharedArrayBuffer(seatBytes()));
  blob.set(packExpert(fill(inter * hidden, 1, 0.03), fill(inter * hidden, 2, 0.03), fill(hidden * inter, 3, 0.03)));
  console.log(`${cpus()[0].model}, ${availableParallelism()} cores, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}`);
  console.log(`one seat: ${blob.length.toLocaleString('en-US')} bytes, ${(3 * hidden * inter / 1e6).toFixed(1)}M weights, packed in ${((performance.now() - t0) / 1000).toFixed(1)}s, leaf ${leafHash(0, blob).toString('hex').slice(0, 12)}`);
  const x = input(1, 7), ms = Number(flag('seconds', '3')) * 1000;
  const bytes = (k: Kernel, js = false) => { const { mem, held } = load(blob, 1, k); return Buffer.from(answer(mem, held[0], x, js).buffer); };
  const right = bytes('plain', true);
  for (const k of KERNELS) {
    const same = bytes(k).equals(right), r = run(blob, 24, 1, ms, k);
    console.log(`${k.padEnd(5)} ${r.median.toFixed(2)} ms a call, against plain JavaScript on a full-size seat: ${same ? 'identical' : 'DIFFERENT'}${k === kernel() ? '  <- this machine uses it' : ''}`);
    if (!same) process.exitCode = 1;
  }
  if (process.argv.includes('--kernels')) process.exit();
  if (process.argv.includes('--chip')) {
    const chipIn = mkdtempSync(join(tmpdir(), 'quorum-chip-')), chip = buildSeatChip(chipIn, console.log);
    if (!chip) process.exit(1);
    const { mem, held } = load(blob, 1, undefined, chip), same = Buffer.from(answer(mem, held[0], x).buffer).equals(right);
    console.log(`compiled for this chip, against plain JavaScript on a full-size seat: ${same ? 'identical' : 'DIFFERENT'}`);
    if (!same) process.exitCode = 1;
    for (const n of flag('cores', '1,4').split(',').map(Number)) for (const t of n === 1 ? [1, 8] : [1]) for (let i = 0; i < Number(flag('rounds', '3')); i++) for (const c of [null, chipIn]) {
      const rs = await Promise.all(Array.from({ length: n }, () => new Promise<ReturnType<typeof run>>((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { blob, ms, chipIn: c, t }, execArgv: process.execArgv }); w.once('message', ok); w.once('error', no); })));
      console.log(`${String(n).padStart(2)} core${n > 1 ? 's' : ' '} ${(c ? 'this chip' : 'WebAssembly').padEnd(12)} ${(rs.reduce((a, r) => a + r.median, 0) / n / t).toFixed(3)} ms ${t > 1 ? `a token, ${t} a call` : 'a call'}  ${rs.reduce((a, r) => a + r.calls / r.ms * 1000, 0).toFixed(0).padStart(5)} calls/s`);
    }
    process.exit();
  }
  const one = run(blob, 24, 1, ms), eight = run(blob, 24, 8, ms);
  console.log(`one core, one token a call: ${one.median.toFixed(2)} ms median, ${one.p95.toFixed(2)} ms p95, ${(one.calls / one.ms * 1000).toFixed(0)} calls/s`);
  console.log(`one core, 8 tokens a call: ${(eight.median / 8).toFixed(2)} ms a token, ${(eight.calls / eight.ms * 1000).toFixed(0)} calls/s`);
  // The same seat behind the real server: a tab, a credit line and a tally on every call, over HTTP on this machine.
  const leaves = [0, 1].map((i) => leafHash(i, blob)), session = Keypair.generate().publicKey, tab = Keypair.generate().publicKey;
  const runtime = await GlmRuntime.load({ name: 'GLM-5.2 shape', root: merkleRoot(leaves), seats: [0, 1], fetch: async (i) => ({ bytes: blob, proof: merkleProof(leaves, i) }) });
  const seat = new Seat({
    runtime, node: Keypair.generate().publicKey, pricePerMCalls: 2_000n, creditMicro: 1_000_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-bench-')), 'seat.json'),
    chain: { tab: async () => ({ payer: tab, sessionKey: session, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n },
  });
  const url = await seat.listen(), body = Buffer.from(encodeInput(fill(hidden, 7, 1))), took: number[] = [];
  let back = 0, tally = '';
  for (const end = performance.now() + ms; performance.now() < end; ) {
    const t1 = performance.now();
    const res = await fetch(`${url}/v1/call`, { method: 'POST', body, headers: { 'content-type': 'application/octet-stream', 'x-quorum-tab': tab.toBase58(), 'x-quorum-seats': String(took.length % 2) } });
    back = (await res.arrayBuffer()).byteLength;
    tally = res.headers.get('x-quorum-calls') ?? '';
    if (!res.ok || back !== vectorBytes()) throw new Error(`call refused: ${res.status}`);
    took.push(performance.now() - t1);
  }
  await seat.close();
  took.sort((a, b) => a - b);
  console.log(`through the seat server, over HTTP: ${took[took.length >> 1].toFixed(2)} ms median, ${took[Math.floor(took.length * 0.95)].toFixed(2)} ms p95, ${body.length} bytes out and ${back} back, ${tally} calls on the tally`);
  for (const n of flag('cores', '4,8').split(',').map(Number)) {
    const rs = await Promise.all(Array.from({ length: n }, () => new Promise<ReturnType<typeof run>>((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { blob, ms }, execArgv: process.execArgv }); w.once('message', ok); w.once('error', no); })));
    console.log(`${n} cores: ${rs.reduce((s, r) => s + r.calls / r.ms * 1000, 0).toFixed(0)} calls/s, ${(rs.reduce((s, r) => s + r.median, 0) / n).toFixed(2)} ms median`);
  }
}
