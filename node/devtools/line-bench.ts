// What it costs a floor to talk to its seats, one request per call against one open line per machine. The seats answer
// at once with bytes of the right size, so what is left is the talking. Nothing is downloaded; under a minute.
//   npx tsx devtools/line-bench.ts        a word of OLMoE 7B, as the live chamber calls it
//   npx tsx devtools/line-bench.ts glm    a word of GLM-5.2, every one of its 600 calls on another machine
import { fork } from 'node:child_process';
import { Agent, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Line, acceptLines, type Reply } from '../src/line.ts';
import { vectorBytes } from '../src/glm/runtime.ts';
import { askHeaders, packAsk } from '../src/seat/ask.ts';

const SHAPES = {
  // 16 layers, about five of the six machines called in each, two experts a call.
  olmoe: { machines: 5, layers: 16, out: 20 + 8 + 2048 * 2 + 2 * 8, back: 2 * 2048 * 4, words: 200, talks: [1, 4] },
  // 75 layers of routed experts, eight seats a layer, each on a machine of its own.
  glm: { machines: 8, layers: 75, out: vectorBytes(6144), back: vectorBytes(6144), words: 25, talks: [1, 4] },
};
const kind = (process.argv.find((a) => a in SHAPES) ?? 'olmoe') as keyof typeof SHAPES, S = SHAPES[kind];
if (process.argv[2] === 'seat') {
  const out = Buffer.alloc(S.back), s = createServer((q, r) => { q.resume(); q.on('end', () => { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': S.back }); r.end(out); }); });
  acceptLines(s, () => ({ status: 200, body: out }));
  s.listen(0, '127.0.0.1', () => process.send!(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
} else {
  const kids = Array.from({ length: S.machines }, () => fork(fileURLToPath(import.meta.url), ['seat', kind]));
  const urls = await Promise.all(kids.map((k) => new Promise<string>((r) => k.on('message', (u) => r(u as string)))));
  const agent = new Agent({ keepAlive: true, maxSockets: 32 }), tab = 'T'.repeat(44), body = new Uint8Array(S.out);
  // Each model's floor as it was before it had lines: node:http for OLMoE, fetch for GLM-5.2.
  const plain = (url: string) => (): Promise<Reply> => kind === 'glm'
    ? fetch(`${url}/v1/call`, { method: 'POST', headers: askHeaders(tab, undefined, '4711'), body }).then(async (r) => ({ status: r.status, body: Buffer.from(await r.arrayBuffer()) }))
    : new Promise<Reply>((ok, no) => {
      const q = request(new URL(`${url}/v1/experts`), { method: 'POST', agent, timeout: 60_000, headers: { 'content-type': 'application/octet-stream', 'x-quorum-tab': tab, 'content-length': String(S.out) } }, (r) => { const c: Buffer[] = []; r.on('data', (d) => c.push(d)); r.on('end', () => ok({ status: 200, body: Buffer.concat(c) })); });
      q.on('error', no);
      q.end(body);
    });
  const lines = urls.map((u) => new Line(u, tab, 60_000, plain(u)));
  const asks = { requests: urls.map(plain), 'one line': lines.map((l) => () => l.send(undefined, kind === 'glm' ? packAsk({ seats: '4711', body }) : body)) };
  const word = async (go: (() => Promise<Reply>)[]) => { for (let l = 0; l < S.layers; l++) for (const r of await Promise.all(go.map((f) => f()))) if (r.body.length !== S.back) throw new Error('a short answer'); };
  console.log(`${kind}: ${S.machines * S.layers} calls a word, ${S.out} bytes out and ${S.back} back; ${cpus()[0]?.model}; node ${process.version}`);
  for (const round of [1, 2]) for (const [name, go] of Object.entries(asks)) for (const talks of S.talks) {
    for (let i = 0; i < Math.ceil(S.words / 3); i++) await word(go);
    const c = process.cpuUsage(), t = performance.now(), n = S.words;
    await Promise.all(Array.from({ length: talks }, async () => { for (let i = 0; i < n; i++) await word(go); }));
    const u = process.cpuUsage(c), per = (ms: number) => (ms / n / talks).toFixed(2);
    console.log(`round ${round}  ${name.padEnd(9)} ${talks} at once: ${per(performance.now() - t)} ms a word, ${per((u.user + u.system) / 1000)} ms of it the floor's own CPU`);
  }
  kids.forEach((k) => k.kill());
  process.exit(0);
}
