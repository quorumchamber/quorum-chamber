// `quorum expert` from the outside: made-up weights in GLM-5.2's shape, a list of prints and a Solana that lives on this
// machine. What it keeps has to be the seat the number on Solana stands for.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACCOUNT, pda, programId } from '../src/chain/program.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { GLM_EXPERT, packExpert } from '../src/glm/q4.ts';
import { expertWeights } from '../src/glm/trial.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { listOf, printOnChain } from '../src/seat/open.ts';
import { published } from './published.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), SEAT = 7231, home = mkdtempSync(join(tmpdir(), 'quorum-expert-'));
let model: Awaited<ReturnType<typeof published>>, prints: Buffer, root: Buffer, solana: 'right' | 'other' | 'quiet' = 'right', url = '', preload = '';

const web = createServer(async (q, r) => {
  if (q.method === 'GET') return void r.end(prints);
  let said = '';
  for await (const c of q) said += c;
  const { id, method, params } = JSON.parse(said), a = Buffer.alloc(2_600);
  if (solana === 'quiet' || method !== 'getAccountInfo' || params[0] !== pda.model(1).toBase58()) return void r.writeHead(500).end();
  a.set(ACCOUNT.Model, 0); a.writeUInt16LE(1, 8); a.write('GLM-5.2', 10);
  (solana === 'right' ? root : Buffer.alloc(32, 0x47)).copy(a, 42);
  a.writeUInt16LE(78, 74); a.writeUInt16LE(3, 76); a.writeUInt16LE(256, 78); a.writeUInt8(8, 80); a.writeUInt32LE(6144, 81); a.writeUInt32LE(20_094_976, 85); // and closed: 0 at 89
  r.setHeader('content-type', 'application/json');
  r.end(JSON.stringify({ jsonrpc: '2.0', id, result: { context: { slot: 1 }, value: { owner: programId().toBase58(), lamports: 1, data: [a.toString('base64'), 'base64'], executable: false, rentEpoch: 0 } } }));
});

before(async () => {
  model = await published([SEAT], { ...GLM_EXPERT });
  const w = await expertWeights(new Checkpoint(model.base, 1), SEAT);
  prints = Buffer.alloc(19_200 * 32);
  leafHash(SEAT, packExpert(w.g, w.u, w.d)).copy(prints, SEAT * 32);
  root = merkleRoot(Array.from({ length: 19_200 }, (_, i) => prints.subarray(i * 32, i * 32 + 32)));
  await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  // Every address outside is turned to this machine, so nothing real is read.
  preload = join(home, 'here.mjs');
  writeFileSync(preload, `const real = fetch; globalThis.fetch = (u, o) => { u = String(u); const to = u.includes('huggingface.co') ? ${JSON.stringify(model.base)} + '/' + u.split('/').at(-1) : u.endsWith('.prints') ? ${JSON.stringify(url)} : u; if (!to.startsWith('http://127.0.0.1')) throw new Error('outside: ' + u); return real(to, o); };`);
});
after(async () => { web.closeAllConnections(); web.close(); await model.close(); });

const run = (...args: string[]) => new Promise<{ code: number; out: string; err: string; kept: boolean }>((done) => {
  const at = mkdtempSync(join(tmpdir(), 'quorum-expert-home-'));
  execFile(process.execPath, ['--import', 'tsx', '--import', preload, CLI, ...args, '--rpc', url], { timeout: 60_000, env: { PATH: process.env.PATH, HOME: at, USERPROFILE: at } },
    (e, out, err) => done({ code: e ? Number(e.code ?? 1) : 0, out, err, kept: existsSync(join(at, '.quorum/glm')) }));
});

test('the seat it makes is held against the number on Solana, and kept', async () => {
  solana = 'right';
  const r = await run('expert', String(SEAT));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^GLM-5\.2 seat 7231: expert 63 of layer 31$/m);
  assert.match(r.out, new RegExp(`^on Solana  in ${root.toString('hex').slice(0, 16)}, the number there for all 19,200$`, 'm'));
  assert.ok(r.kept);
});

test('without an answer from Solana it says so, and still makes the seat', async () => {
  solana = 'quiet';
  const r = await run('expert', String(SEAT));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^on Solana  not checked: /m);
  assert.doesNotMatch(r.out, /the number there/);
  assert.ok(r.kept);
});

test('a list of prints that is not the one on Solana is no use, and a seat with another print is not kept', async () => {
  solana = 'other';
  const list = await run('expert', String(SEAT));
  assert.match(list.out, /^on Solana  not checked: the list of seat prints does not add up to the number on Solana$/m);
  // The list and Solana agree, and this seat isn't in it.
  solana = 'right';
  const was = { prints, root };
  prints = Buffer.from(prints); prints.fill(9, SEAT * 32, SEAT * 32 + 32);
  root = merkleRoot(Array.from({ length: 19_200 }, (_, i) => prints.subarray(i * 32, i * 32 + 32)));
  const r = await run('expert', String(SEAT));
  ({ prints, root } = was);
  assert.equal(r.code, 1);
  assert.match(r.out, /but this seat should be 0909090909090909$/m);
  assert.match(r.err, /so it was not saved/);
  assert.ok(!r.kept);
});

test('its seats can not be claimed while they are closed, and nothing is signed or made for them', async () => {
  solana = 'right';
  const key = join(home, 'wallet.json');
  writeFileSync(key, JSON.stringify([...(await import('@solana/web3.js')).Keypair.generate().secretKey]));
  for (const a of [['claim', '--model', '1', '--seats', '0-7', '--wallet', key], ['join', '--model', '1']]) {
    const r = await run(...a);
    assert.equal(r.code, 1, a[0]);
    assert.match(r.err, /the 19,200 seats of GLM-5\.2 are not open to claim yet\. The ones that are: /);
    assert.equal(r.out, '');
  }
});

test('the list this site serves is the one on Solana', async () => {
  const { readFileSync } = await import('node:fs'), real = globalThis.fetch, file = readFileSync(new URL('../../web/public/glm-5.2.prints', import.meta.url));
  globalThis.fetch = (async (u: string) => { assert.equal(u, listOf('glm-5.2')); return new Response(file); }) as typeof fetch;
  try {
    const weightsRoot = Buffer.from('47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a', 'hex');
    for (const seat of [0, 7231, 19_199]) assert.deepEqual(await printOnChain({ weightsRoot }, seat), file.subarray(seat * 32, seat * 32 + 32));
    await assert.rejects(printOnChain({ weightsRoot }, 19_200), /seats are 0-19199/);
  } finally { globalThis.fetch = real; }
});
