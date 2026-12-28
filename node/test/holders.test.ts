// The list of who holds the demo's seats: what it says, and how often it may read the chain.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Keypair, type Connection, type PublicKey } from '@solana/web3.js';
import { ACCOUNT, pda, programId } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { FloorServer, type House } from '../src/real/floor-server.ts';
import { C, Random } from './random-moe.ts';

const key = () => Keypair.generate().publicKey;

test('reading the list looks at the chain again, but never twice at once and no more often than it may', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let looks = 0, ready = () => {};
  const had = key().toBase58(), holders = [{ wallet: had }];
  const house = { who: () => ({ model: 3, holders }), meet: () => { looks++; return new Promise<void>((r) => { ready = r; }); }, close: () => {} } as unknown as House;
  const floor = new FloorServer({ c: C, source: new Random(), seatUrls: [], pricePerMCalls: 1n, creditMicro: 1n, host: '127.0.0.1', port: 0 });
  const url = await floor.listen(), get = async (wallet = '') => (await fetch(`${url}/v1/holders${wallet && `?wallet=${wallet}`}`)).json();
  const later = async (ms: number) => { ready(); await new Promise((r) => setImmediate(r)); mock.timers.tick(ms); };
  try {
    assert.equal(await get(), null, 'no second look, no list');
    floor.house = house;
    assert.equal((await get()).model, 3);
    assert.equal(looks, 1);
    mock.timers.tick(600_000);
    await get();
    assert.equal(looks, 1, 'the first look is still under way');
    await later(0);
    await get();
    assert.equal(looks, 2);
    await later(31_000);
    await get();
    await get(had);
    assert.equal(looks, 2, 'nobody new: half a minute is too soon');
    await get(key().toBase58());
    await get(key().toBase58());
    assert.equal(looks, 3, 'a wallet that is not on the list yet may have claimed a moment ago');
    await later(29_000);
    await get(key().toBase58());
    assert.equal(looks, 3);
    await later(92_000);
    await get();
    assert.equal(looks, 4);
  } finally {
    ready();
    await floor.close();
    mock.timers.reset();
  }
});

test('what a tab has paid each node is read together, and a node that never cashed in has zero', async () => {
  const tab = key(), session = key(), nodes = Array.from({ length: 130 }, key), paid = new Map([[3, 70_000n], [129, 10_000n]]), asks: number[] = [];
  const slips = new Map([...paid].map(([i, sum]) => {
    const redeemed = Buffer.alloc(8);
    redeemed.writeBigUInt64LE(sum);
    return [pda.slip(tab, nodes[i], session, programId()).toBase58(), Buffer.concat([ACCOUNT.Slip, tab.toBuffer(), nodes[i].toBuffer(), session.toBuffer(), redeemed, Buffer.alloc(33)])];
  }));
  const conn = {
    getMultipleAccountsInfo: async (keys: PublicKey[]) => { asks.push(keys.length); return keys.map((k) => { const data = slips.get(k.toBase58()); return data ? { data } : null; }); },
  } as unknown as Connection;
  const sums = await new ChainReader(conn).cashed(tab, nodes, session);
  assert.deepEqual(asks, [100, 30]);
  assert.deepEqual(sums, nodes.map((_, i) => paid.get(i) ?? 0n));
});

test('a step on the way to a seat is answered with nothing, and nothing that could name a visitor is taken for one', async () => {
  const floor = new FloorServer({ c: C, source: new Random(), seatUrls: [], pricePerMCalls: 1n, creditMicro: 1n, host: '127.0.0.1', port: 0 }), url = await floor.listen();
  try {
    for (const name of ['home', 'home-phone', 'live', 'live-phone', 'seat', 'seat-phone', 'ask', 'look', 'look-phone', 'send', 'wallet', 'short', 'sign', 'no', 'fail', 'claimed', 'open', 'glmfold']) {
      const r = await fetch(`${url}/v1/step/${name}`);
      assert.deepEqual([r.status, await r.text()], [204, ''], name);
    }
    for (const name of ['4cGuJkyY2oTRi1CJ4uKZerFntMHLSNMctLiKK2qw4DRU', 'seat7', 'look/me', 'averyveryverylongname', '']) assert.equal((await fetch(`${url}/v1/step/${name}`)).status, 404, name);
  } finally {
    await floor.close();
  }
});
