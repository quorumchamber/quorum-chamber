// `quorum ask` with no tab: a question to the demo, from a screen, a script, a pipe, and an agent that leaves its pipe open.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { randomChamber } from './random-moe.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
let chamber: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { chamber = await randomChamber(); });
after(() => chamber.close());

type Input = 'nothing' | 'open' | { file: string } | { pipe: string; late?: number };
function run(args: string[], input: Input, floor = chamber.url) {
  const t0 = performance.now();
  return new Promise<{ out: string; err: string; code: number | null; ms: number }>((done) => {
    const p = spawn(process.execPath, ['--import', 'tsx', CLI, ...args], { env: { ...process.env, QUORUM_FLOOR: floor, QUORUM_CHECK: '1' }, stdio: [input === 'nothing' ? 'ignore' : typeof input === 'object' && 'file' in input ? openSync(input.file, 'r') : 'pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout!.on('data', (b) => { out += b; }); p.stderr!.on('data', (b) => { err += b; });
    if (typeof input === 'object' && 'pipe' in input) setTimeout(() => p.stdin!.end(input.pipe), input.late ?? 0);
    p.on('close', (code) => { p.stdin?.destroy(); done({ out, err, code, ms: performance.now() - t0 }); });
  });
}

test('a script gets the bare words, and an open pipe that stays empty keeps nobody waiting', async () => {
  const [plain, open] = await Promise.all([run(['ask', 'why', 'is', 'it', 'so'], 'nothing'), run(['ask', 'why', 'is', 'it', 'so'], 'open')]);
  for (const r of [plain, open]) { assert.equal(r.code, 0, r.err); assert.doesNotMatch(r.out, /\x1b|tokens a second/); assert.ok(r.out.endsWith('\n')); }
  assert.ok(open.ms < plain.ms + 6_000, `${open.ms} next to ${plain.ms}`);
});

test('what is piped or redirected in is what the question is about', async () => {
  const text = 'The lease was signed by Nora Lund on 3 May.', file = join(mkdtempSync(join(tmpdir(), 'quorum-ask-')), 'lease.txt');
  writeFileSync(file, text);
  const all = await Promise.all([run(['ask', 'who signed it'], { pipe: text }), run(['ask', 'who signed it'], { file }), run(['ask', 'who signed it', '-'], { pipe: text, late: 3_500 })]);
  for (const r of all) { assert.equal(r.code, 0, r.err); assert.match(r.out, /Read all 10 words/); }
});

test('on a screen the seats light up, and our own command is not told about an address', async () => {
  process.env.QUORUM_FLOOR = chamber.url;
  const { askLive } = await import('../src/asking.ts');
  let seen = '';
  await askLive('why is it so', null, { isTTY: true, write: (b: Uint8Array | string) => { seen += typeof b === 'string' ? b : Buffer.from(b).toString(); return true; } } as unknown as NodeJS.WriteStream);
  assert.match(seen, /▀/); assert.match(seen, /tokens a second|chose to say nothing/); assert.doesNotMatch(seen, /after \/ask\//);
  const curl = await new Promise<string>((done) => get(`${chamber.url}/ask/why+is+it+so`, { headers: { 'user-agent': 'curl/8 quorum-check' } }, async (res) => { let s = ''; for await (const b of res) s += b; done(s); }));
  assert.match(curl, /▀/); assert.match(curl, /after \/ask\//);
});

test('nothing asked, and nobody there', async () => {
  assert.match((await run(['ask'], 'nothing')).out, /Ask the live model something/);
  const no = await run(['ask', 'why'], 'nothing', 'http://127.0.0.1:9');
  assert.equal(no.code, 1); assert.match(no.err, /cannot be reached right now/);
});
