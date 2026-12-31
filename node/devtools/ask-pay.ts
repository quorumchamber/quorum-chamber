// `quorum ask --pay` end to end on a local validator (127.0.0.1 only): the command line asks the paid door, signs the cent it
// is asked for, and in that one transaction most of it lands with the three holders who checked the answer.
//
//   npx tsx devtools/ask-pay.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import type { PublicKey } from '@solana/web3.js';
import { askPaid, unbroken } from '../src/paying.ts';
import { centRoom } from './cent-room.ts';

const PORT = 3981, floor = `http://127.0.0.1:${PORT}`;
const room = await centRoom({ port: PORT, paceMs: 5 }), { conn, usdc, buyer, shop, seated } = room;
const money = async (to: PublicKey) => Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, to), 'confirmed')).value.amount);
const all = async () => ({ buyer: await money(buyer.publicKey), shop: await money(shop.publicKey), seats: await Promise.all(seated.map((s) => money(s.wallet))) });
const dir = mkdtempSync(join(tmpdir(), 'ask-pay-'));
try {
  const was = await all(), lines: string[] = [], t0 = Date.now();
  const got = await askPaid('Why is the sky dark at night?', buyer, (l) => lines.push(l), floor);
  const ms = Date.now() - t0, now = await all(), to = now.seats.map((v, i) => v - was.seats[i]);
  assert.ok(unbroken(got), 'the words are the sealed ones');
  assert.equal(was.buyer - now.buyer, 10_000);
  assert.ok(to.every((v) => v > 0), `every holder who checked got some: ${to}`);
  const seats = to.reduce((a, b) => a + b, 0);
  assert.ok(seats > 8_990 && seats <= 9_000, `nine tenths to the seats: ${seats}`);
  assert.equal(now.shop - was.shop, 10_000 - seats);
  assert.ok(lines.some((l) => l.startsWith('Settled on Solana: ')) && lines.includes('These are the words that were sealed before you paid.'));
  console.log(lines.join('\n'));
  console.log(`\nin-process: ${ms} ms; ${to.map((v) => (v / 1e4).toFixed(3)).join(' + ')} cents to three holders, ${((now.shop - was.shop) / 1e4).toFixed(3)} to us`);

  // The same through the command a person types, with the wallet in a file.
  const file = join(dir, 'id.json');
  writeFileSync(file, JSON.stringify([...buyer.secretKey]));
  const before = await money(buyer.publicKey);
  const { stdout } = await promisify(execFile)('npx', ['tsx', 'src/cli.ts', 'ask', '--pay', 'Name my cat. She steals socks.', '--wallet', file], { env: { ...process.env, QUORUM_FLOOR: floor }, timeout: 120_000 });
  assert.match(stdout, /Settled on Solana: \S{60,}/);
  assert.match(stdout, /These are the words that were sealed before you paid\./);
  assert.equal(before - (await money(buyer.publicKey)), 10_000);
  console.log('\ncommand line: paid a cent and got the sealed words back');
} finally { rmSync(dir, { recursive: true, force: true }); room.close(); }
process.exit(0);
