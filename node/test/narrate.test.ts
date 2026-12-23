import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { narrate, worked } from '../src/seat/narrate.ts';
import { Seat, toyRuntime, type SeatChain } from '../src/seat/server.ts';
import { TOY } from '../src/model/toy.ts';

const usd = (micro: bigint) => `$${Number(micro) / 1e6}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a seat speaks at its first call, rests, and then says what came in the meantime', async () => {
  const session = Keypair.generate().publicKey, node = Keypair.generate().publicKey;
  const tabs = [Keypair.generate().publicKey, Keypair.generate().publicKey];
  const chain: SeatChain = {
    tab: async (t) => (tabs.some((x) => x.equals(t)) ? { payer: t, sessionKey: session, mint: PublicKey.default, id: 1n, deposit: 1n << 50n, paid: 0n, openedAt: 0n, closingAt: 0n } : null),
    rateBp: async () => 0,
    redeemed: async () => 0n,
  };
  const seat = new Seat({ runtime: toyRuntime(TOY, [0, 1, 2, 3]), node, chain, pricePerMCalls: 2_000_000_000n, creditMicro: 1n << 50n, store: join(mkdtempSync(join(tmpdir(), 'quorum-narrate-')), 'seat.json') });
  const x = Buffer.alloc(TOY.hidden * 8);
  const call = async (tab: number, seats: string) => {
    const headers = { 'x-quorum-tab': tabs[tab].toBase58(), 'content-type': 'application/octet-stream', 'x-quorum-seats': seats };
    assert.equal((await seat.hear('POST', '/v1/call', headers, () => x)).status, 200);
  };
  const said: string[] = [];
  const stop = narrate(seat, (line) => said.push(line), usd, { everyMs: 10, restMs: 200 });
  await wait(50);
  assert.deepEqual(said, [], 'nothing to say yet');
  await call(0, '1');
  await wait(40);
  assert.deepEqual(said, ['answered 1 call, worth $0.002']);
  await call(0, '1,2');
  await call(1, '0,3');
  await wait(40);
  assert.equal(said.length, 1, 'it rests in between');
  await wait(250);
  assert.deepEqual(said.slice(1), ['answered 4 calls, worth $0.008; 5 calls and $0.01 in all']);
  await wait(250);
  assert.equal(said.length, 2, 'a quiet seat stays quiet');
  assert.deepEqual(worked(seat), { calls: 5n, owed: 10_000n });
  stop();
});

test('a call worth less than a millionth of a dollar is counted without a price', async () => {
  const tab = Keypair.generate().publicKey, said: string[] = [];
  const chain: SeatChain = { tab: async () => ({ payer: tab, sessionKey: tab, mint: PublicKey.default, id: 1n, deposit: 1n << 50n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  const seat = new Seat({ runtime: toyRuntime(TOY, [0]), node: tab, chain, pricePerMCalls: 2_000n, creditMicro: 1n << 50n, store: join(mkdtempSync(join(tmpdir(), 'quorum-narrate-')), 'seat.json') });
  const stop = narrate(seat, (line) => said.push(line), usd, { everyMs: 5, restMs: 0 });
  for (let i = 0; i < 2; i++) {
    await seat.hear('POST', '/v1/call', { 'x-quorum-tab': tab.toBase58(), 'content-type': 'application/octet-stream', 'x-quorum-seats': '0' }, () => Buffer.alloc(TOY.hidden * 8));
    await wait(40);
  }
  assert.deepEqual(said, ['answered 1 call', 'answered 1 call; 2 calls in all']);
  stop();
});
