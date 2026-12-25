// Many people asking the live chamber at the same moment: how much it writes for all of them together, one conversation at a
// time through the layers and in shared rounds (Together, src/real/moe.ts). Made-up weights of OLMoE's own shape, and six
// machines that are processes here, behind the real lines. Nothing is downloaded.
//   npx tsx devtools/crowd-bench.ts [threads, default 4] [ms a seat call takes, default 0.24] [--wasm]
import { fork } from 'node:child_process';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance as usage } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@solana/web3.js';
import { acceptLines } from '../src/line.ts';
import { buildNative, loadNative } from '../src/native.ts';
import { Chamber, type Machine } from '../src/real/chamber.ts';
import { generate, OLMOE as c, Together } from '../src/real/moe.ts';
import { pastOn } from '../src/real/past.ts';
import { madeFloor } from './made-floor.ts';

if (process.send) {
  // A machine: it takes its time over a call and answers with nothing in particular.
  const ms = Number(process.argv[2]), s = createServer(), nothing = Buffer.alloc(4096 * c.hidden * 4);
  acceptLines(s, (_tab, _voucher, b) => {
    const jobs = b.readUInt32LE(16), until = performance.now() + ms * (0.6 + 0.4 * jobs);
    while (performance.now() < until);
    return { status: 200, body: nothing.subarray(0, jobs * c.hidden * 4) };
  });
  s.listen(0, '127.0.0.1', () => process.send!((s.address() as { port: number }).port));
} else {
  const nums = process.argv.slice(2).filter((v) => /^[\d.]+$/.test(v)).map(Number), threads = nums[0] ?? 4, ms = nums[1] ?? 0.24;
  const file = process.argv.includes('--wasm') ? null : buildNative(join(tmpdir(), 'chamber-bench'), console.log), native = file ? loadNative(file) : null;
  pastOn(native);
  const { a, f } = madeFloor(threads, native), kids = Array.from({ length: 6 }, () => fork(fileURLToPath(import.meta.url), [String(ms)], { execArgv: process.execArgv }));
  const machines: Machine[] = await Promise.all(kids.map(async (k, index) => ({
    index, label: `m${index}`, url: `http://127.0.0.1:${await new Promise((r) => k.once('message', r))}`, node: Keypair.generate().publicKey, seats: new Set(Array.from({ length: 1024 }, (_, s) => s).filter((s) => s % 6 === index)), calls: 0n, paid: 0n, ms: 0, requests: 0,
  })));
  const ch = new Chamber(c, machines, null, 1_000_000n, 1_000_000_000n), WORDS = 20;
  console.log(`${cpus()[0]?.model}, ${cpus().length} cores seen; ${threads} threads; ${native ? native.name : 'wasm'}; ${ms} ms a seat call`);
  for (const many of [1, 2, 4, 8, 16]) for (const shared of [false, true]) {
    const together = shared ? new Together(a, f) : undefined, first: number[] = [], t0 = performance.now();
    let words = 0, work = 0;
    const loop = usage.eventLoopUtilization(), cpu = process.cpuUsage();
    await Promise.all(Array.from({ length: many }, async (_, i) => {
      const talk = ch.talk();
      let since = 0;
      const r = await generate(a, f, Array.from({ length: 24 }, (_, k) => 100 + 7 * k + i), talk.call, { maxNew: WORDS, temperature: 1, topP: 1, seed: `${i}`, together }, (s) => { if (!s.prefill) { words++; since ||= first.push(performance.now() - t0); } });
      work += r.session.workMs;
    }));
    const all = performance.now() - t0, busy = usage.eventLoopUtilization(loop).utilization, used = process.cpuUsage(cpu);
    console.log(`${String(many).padStart(2)} at once, ${shared ? 'shared rounds' : 'one by one   '}: ${(words / all * 1000).toFixed(1).padStart(5)} words a second together, ${(words / many / all * 1000).toFixed(1).padStart(4)} each, the last first word after ${Math.max(...first).toFixed(0)} ms, the floor's sums ${(work / words).toFixed(1)} ms a word, this thread busy ${Math.round(100 * busy)}%, ${((used.user + used.system) / 1000 / all).toFixed(1)} cores${together ? `, up to ${together.most} a round` : ''}`);
  }
  ch.close();
  kids.forEach((k) => k.kill());
  await a.close();
}
