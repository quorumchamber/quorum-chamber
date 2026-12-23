// What it costs a floor to talk to its seats, one request per call against one open line per machine. The seats answer
// at once with bytes of the right size, so what is left is the talking. Nothing is downloaded; about ten seconds.
//   npx tsx devtools/line-bench.ts
import { fork } from 'node:child_process';
import { Agent, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Line, acceptLines, type Reply } from '../src/line.ts';

const HIDDEN = 2048, JOBS = 2, REQ = 20 + 8 + HIDDEN * 2 + JOBS * 8, RES = JOBS * HIDDEN * 4;
if (process.argv[2] === 'seat') {
  const out = Buffer.alloc(RES), s = createServer((q, r) => { q.resume(); q.on('end', () => { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': RES }); r.end(out); }); });
  acceptLines(s, () => ({ status: 200, body: out }));
  s.listen(0, '127.0.0.1', () => process.send!(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
} else {
  const kids = Array.from({ length: 5 }, () => fork(fileURLToPath(import.meta.url), ['seat']));
  const urls = await Promise.all(kids.map((k) => new Promise<string>((r) => k.on('message', (u) => r(u as string)))));
  const agent = new Agent({ keepAlive: true, maxSockets: 32 }), tab = 'T'.repeat(44), body = new Uint8Array(REQ);
  const plain = (url: string) => () => new Promise<Reply>((ok, no) => {
    const q = request(new URL(`${url}/v1/experts`), { method: 'POST', agent, timeout: 60_000, headers: { 'content-type': 'application/octet-stream', 'x-quorum-tab': tab, 'content-length': String(REQ) } }, (r) => { const c: Buffer[] = []; r.on('data', (d) => c.push(d)); r.on('end', () => ok({ status: 200, body: Buffer.concat(c) })); });
    q.on('error', no);
    q.end(body);
  });
  const lines = urls.map((u) => new Line(u, tab, 60_000, plain(u))), asks = { requests: urls.map(plain), 'one line': lines.map((l) => () => l.send(undefined, body)) };
  // A word of OLMoE 7B: 16 layers, about five of the six machines called in each.
  const word = async (go: (() => Promise<Reply>)[]) => { for (let l = 0; l < 16; l++) await Promise.all(go.map((f) => f())); };
  console.log(`${cpus()[0]?.model}; node ${process.version}`);
  for (const round of [1, 2]) for (const [name, go] of Object.entries(asks)) for (const talks of [1, 4]) {
    for (let i = 0; i < 60; i++) await word(go);
    const c = process.cpuUsage(), t = performance.now(), n = 200;
    await Promise.all(Array.from({ length: talks }, async () => { for (let i = 0; i < n; i++) await word(go); }));
    const u = process.cpuUsage(c), per = (ms: number) => (ms / n / talks).toFixed(2);
    console.log(`round ${round}  ${name.padEnd(9)} ${talks} at once: ${per(performance.now() - t)} ms a word, ${per((u.user + u.system) / 1000)} ms of it the floor's own CPU`);
  }
  kids.forEach((k) => k.kill());
  process.exit(0);
}
