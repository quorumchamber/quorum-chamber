import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, type Connection, type PublicKey } from '@solana/web3.js';
import { ChainReader, RpcBudgetError, maskRpc } from '../src/chain/reader.ts';
import { Seat, toyRuntime } from '../src/seat/server.ts';
import { TOY } from '../src/model/toy.ts';

const SECRET = 'alch_SECRETkey-123';

function fakeConn(o: { delayMs?: number; fail?: string } = {}) {
  let calls = 0;
  const conn = {
    async getAccountInfo(_: PublicKey) {
      calls++;
      await new Promise((r) => setTimeout(r, o.delayMs ?? 5));
      if (o.fail) throw new Error(o.fail);
      return null;
    },
  } as unknown as Connection;
  return { conn, calls: () => calls };
}

test('callers that miss the cache together share one RPC request', async () => {
  const f = fakeConn({ delayMs: 20 });
  const reader = new ChainReader(f.conn);
  const tab = Keypair.generate().publicKey;
  const all = await Promise.all(Array.from({ length: 20 }, () => reader.tab(tab)));
  assert.equal(f.calls(), 1);
  assert.equal(reader.rpcCalls, 1);
  assert.ok(all.every((t) => t === null));
  await reader.tab(tab);
  assert.equal(f.calls(), 1, 'the answer stays cached');
});

test('past the budget, uncached reads fail fast and cached ones still answer', async () => {
  const f = fakeConn();
  const reader = new ChainReader(f.conn, undefined, 30_000, { budgetPerMin: 3 });
  const tabs = Array.from({ length: 4 }, () => Keypair.generate().publicKey);
  for (const t of tabs.slice(0, 3)) await reader.tab(t);
  await assert.rejects(reader.tab(tabs[3]), RpcBudgetError);
  assert.equal(f.calls(), 3, 'the refused read never reached the RPC');
  assert.equal(reader.refused, 1);
  assert.equal(await reader.tab(tabs[0]), null, 'a cached tab is still read');
});

test('a read started before forget does not overwrite the fresh one', async () => {
  let n = 0;
  const conn = {
    async getAccountInfo() {
      const mine = ++n;
      await new Promise((r) => setTimeout(r, mine === 1 ? 60 : 5));
      return mine === 1 ? { owner: Keypair.generate().publicKey, data: Buffer.alloc(0) } : null;
    },
  } as unknown as Connection;
  const reader = new ChainReader(conn);
  const tab = Keypair.generate().publicKey;
  const old = reader.tab(tab);
  await new Promise((r) => setTimeout(r, 10));
  reader.forget(`tab:${tab.toBase58()}`);
  assert.equal(await reader.tab(tab), null);
  await old;
  assert.equal(n, 2);
  assert.equal(await reader.tab(tab), null);
  assert.equal(n, 2, 'the fresh answer is the one kept');
});

test('RPC keys are masked in text that may be printed or sent', () => {
  const a = maskRpc(`error sending request for url (https://solana-mainnet.g.alchemy.com/v2/${SECRET})`);
  assert.ok(!a.includes(SECRET));
  assert.ok(a.includes('/v2/***)'));
  const b = maskRpc(`https://mainnet.helius-rpc.com/?api-key=${SECRET}&x=1`);
  assert.ok(!b.includes(SECRET));
  assert.ok(b.includes('api-key=***&x=1'));
  assert.equal(maskRpc('https://api.mainnet-beta.solana.com'), 'https://api.mainnet-beta.solana.com');
});

test('a seat that cannot read chain answers 503 and never repeats the RPC error', async () => {
  const seat = new Seat({
    runtime: toyRuntime(TOY, [0, 1]), node: Keypair.generate().publicKey, pricePerMCalls: 2_000n, creditMicro: 20_000n,
    store: join(mkdtempSync(join(tmpdir(), 'quorum-reader-')), 'seat.json'),
    chain: {
      tab: async () => { throw new Error(`error sending request for url (https://solana-mainnet.g.alchemy.com/v2/${SECRET})`); },
      rateBp: async () => 0,
      redeemed: async () => 0n,
    },
  });
  const url = await seat.listen();
  try {
    const res = await fetch(`${url}/v1/call`, { method: 'POST', headers: { 'x-quorum-tab': Keypair.generate().publicKey.toBase58() }, body: '{}' });
    const text = await res.text();
    assert.equal(res.status, 503);
    assert.ok(!text.includes(SECRET));
    assert.ok(!text.includes('alchemy'));
  } finally {
    await seat.close();
  }
});
