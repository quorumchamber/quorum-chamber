// `quorum repo`: a folder of code in GLM-5.2's own tokens, counted here, and a question about it that sends its documents and not its code.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { asked, drawn, repoSays } from '../src/repo.ts';
import { WHOLE } from '../src/read/repo.ts';
import { Words } from '../src/read/words.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), LIST = fileURLToPath(new URL('../../web/public/glm.words', import.meta.url));
const w = new Words(new Uint8Array(gunzipSync(readFileSync(LIST)))), plain = (s: string) => s.replace(/\x1b\[[\d;]*m/g, '');
const run = (args: string[], cwd: string, env: Record<string, string> = {}) => new Promise<{ out: string; err: string; code: number | null }>((done) => {
  const p = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), CLI, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, npm_command: '', QUORUM_CHECK: '1', QUORUM_WORDS: LIST, QUORUM_FLOOR: 'http://127.0.0.1:9', QUORUM_HOME: mkdtempSync(join(tmpdir(), 'quorum-home-')), ...env } });
  let out = '', err = ''; p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { err += b; }); p.on('close', (code) => done({ out, err, code }));
});
/** A project with something git ignores, something new, a lock file and a picture. */
function project(git: boolean) {
  const dir = join(mkdtempSync(join(tmpdir(), 'quorum-repo-')), 'boat'), put = (path: string, text: string | Buffer) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  put('README.md', `# Boat\n\n${'It keeps a small boat afloat. '.repeat(12)}\n\n## Build\n\nRun this:\n\n\`\`\`\nmake boat\n\`\`\`\n`); put('src/hull.ts', 'export const planks = 24;\n'.repeat(40)); put('src/new.ts', 'export const sail = true;\n');
  put('package-lock.json', '{}'); put('logo.png', Buffer.from([137, 80, 0, 0])); put('node_modules/x/index.js', 'x()\n'.repeat(900)); put('secret.txt', 'never counted\n'.repeat(50)); put('.gitignore', 'node_modules\nsecret.txt\n');
  if (git) { execFileSync('git', ['init', '-q'], { cwd: dir }); execFileSync('git', ['add', 'README.md', 'src/hull.ts', 'package-lock.json', 'logo.png', '.gitignore'], { cwd: dir }); }
  return { dir, tokens: (paths: string[]) => paths.reduce((n, p) => n + w.count(readFileSync(join(dir, p), 'utf8')), 0) };
}

test('what git keeps and what is new count, and what it ignores does not', async () => {
  const at = project(true), all = at.tokens(['README.md', 'src/hull.ts', 'src/new.ts', '.gitignore']), home = mkdtempSync(join(tmpdir(), 'quorum-home-'));
  const r = await run(['repo'], at.dir, { QUORUM_HOME: home });
  assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`^boat is ${all.toLocaleString('en-US')} tokens\\. It fits a thousand times over\\.\\n`));
  assert.match(r.out, /4 files counted, and 2 left out/); assert.match(r.out, /None of it was sent anywhere/); assert.match(r.out, /: quorum repo "how do I build it"/); assert.doesNotMatch(r.out, /\x1b|⣿/);
  // The list of tokens is kept, so the next time needs no network; one that was cut short is read again.
  assert.ok(existsSync(join(home, 'glm.words'))); assert.equal((await run(['repo', at.dir], tmpdir(), { QUORUM_HOME: home, QUORUM_WORDS: 'http://127.0.0.1:9/' })).out, r.out);
  writeFileSync(join(home, 'glm.words'), readFileSync(LIST).subarray(0, 9_000)); const cut = await run(['repo', at.dir], tmpdir(), { QUORUM_HOME: home, QUORUM_WORDS: 'http://127.0.0.1:9/' });
  assert.equal(cut.code, 1); assert.match(cut.err, /can’t be read from quorumchamber\.com right now/);
});

test('without git the folders that tools fill are left out, and npx is told how to go on', async () => {
  const at = project(false), r = await run(['repo', '.'], at.dir, { npm_command: 'exec' });
  assert.match(r.out, new RegExp(`^boat is ${at.tokens(['README.md', 'src/hull.ts', 'src/new.ts', '.gitignore', 'secret.txt']).toLocaleString('en-US')} tokens`), r.err); assert.match(r.out, /: npx quorumchamber repo "how do I build it"/);
});

test('a question sends the documents and none of the code', async () => {
  const at = project(true); let got = { url: '', method: '', body: '', agent: '' };
  const floor = createServer(async (req: IncomingMessage, res) => { let body = ''; for await (const b of req) body += b; got = { url: decodeURIComponent(req.url!), method: req.method!, body, agent: String(req.headers['user-agent']) }; if (/DROP/.test(got.url)) { res.writeHead(403, { 'content-type': 'text/html' }); return res.end('<h1>Blocked</h1>'); } res.end('Run make boat.\n'); });
  await new Promise<void>((r) => floor.listen(0, '127.0.0.1', r)); const QUORUM_FLOOR = `http://127.0.0.1:${(floor.address() as AddressInfo).port}`;
  try {
    const r = await run(['repo', 'what', 'does', '--fast', 'do'], at.dir, { QUORUM_FLOOR });
    assert.equal(r.out, 'Run make boat.\n', r.err); assert.equal(got.url, '/ask/what does --fast do'); assert.equal(got.method, 'PUT'); assert.match(got.agent, /quorum-check/);
    assert.match(got.body, /It keeps a small boat afloat/); assert.match(got.body, /Run this: make boat/); assert.doesNotMatch(got.body, /planks|sail|never counted/);
    await run(['repo', at.dir, 'how do I build it'], tmpdir(), { QUORUM_FLOOR }); assert.equal(got.url, '/ask/how do I build it');
    const no = await run(['repo', at.dir, "why '; DROP TABLE boats"], tmpdir(), { QUORUM_FLOOR }); assert.equal(no.code, 1); assert.match(no.err, /took that text for an attack/); assert.doesNotMatch(no.err, /Blocked|</);
  } finally { floor.close(); }
});

test('what is a folder and what is a question', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-is-'));
  assert.deepEqual(asked([]), { dir: process.cwd(), question: '' }); assert.deepEqual(asked([dir]), { dir, question: '' }); assert.deepEqual(asked([dir, 'why', 'so']), { dir, question: 'why so' });
  assert.deepEqual(asked(['how do I build it']), { dir: process.cwd(), question: 'how do I build it' });
  assert.throws(() => asked(['nope']), /there is no folder nope here$/); assert.throws(() => asked(['./no/such']), /no folder/); assert.throws(() => asked(['facebook/react']), /quorumchamber\.com\/repo\/#facebook\/react counts it/); assert.throws(() => asked(['https://github.com/a/b.git']), /repo\/#a\/b /);
});

test('the picture: a project that fits leaves room, and one that does not is only lit as far as GLM-5.2 reads', () => {
  const lit = (l: string[]) => l.join('').split('\x1b[38;5;').slice(1).reduce((k, part) => { const cut = part.indexOf('m'); return k + (part.slice(0, cut) === '240' ? 0 : [...part.slice(cut + 1)].filter((c) => c === '⣿').length); }, 0);
  const half = drawn([{ name: 'a', tokens: WHOLE / 2, files: 1 }], 72), twice = drawn([{ name: 'a', tokens: WHOLE * 1.5, files: 1 }, { name: 'b', tokens: WHOLE * 0.5, files: 1 }], 72);
  assert.equal(half.length, 12); for (const l of [...half, ...twice]) assert.equal([...plain(l)].length, 74);
  assert.equal(lit(half), 432); assert.equal(lit(twice), 432); assert.equal(half.join('').split('⠐').length - 1, 432); assert.ok(!twice.join('').includes('⠐'));
  const says = plain(repoSays('it', { counted: [['a/x', WHOLE * 7], ['b/y', 1]], left: 1_234 })); assert.match(says, /it is 7,340,033 tokens\. It’s 7\.0 times too long\./); assert.match(says, /b +1 +under 0\.1%/); assert.match(says, /4\.4 billion times/);
  for (const l of says.split('\n')) assert.ok(l.length <= 80, l);
});

test('the page and the terminal count the same way', () => {
  for (const f of ['words', 'repo', 'readme']) assert.equal(readFileSync(new URL(`../src/read/${f}.ts`, import.meta.url), 'utf8'), readFileSync(new URL(`../../web/src/lib/${f}.ts`, import.meta.url), 'utf8'), f);
});
