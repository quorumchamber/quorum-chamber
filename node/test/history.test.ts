import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { keepCalls } from '../src/floor/carry.ts';
import type { Replica } from '../src/floor/swarm.ts';
import { historyOf, readHistory } from '../src/real/history.ts';
import { seatCount } from '../src/real/moe.ts';
import { C, randomChamber } from './random-moe.ts';

const path = join(mkdtempSync(join(tmpdir(), 'quorum-history-')), 'history.json');
const ask = async (url: string) => (await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'count me', maxTokens: 6, seed: 's' }) })).text();

test('a new floor goes on from the totals of the one before it', async () => {
  const one = await randomChamber({ history: join(path, 'none') });
  await ask(one.url);
  const was = one.floor.status(), kept = historyOf(was, null);
  await one.close();
  writeFileSync(path, JSON.stringify(kept));

  const two = await randomChamber({ history: path });
  try {
    const now = two.floor.status();
    assert.equal(now.since, was.since);
    assert.deepEqual(now.seatCalls, was.seatCalls);
    assert.deepEqual(now.served, was.served);
    assert.ok(now.audit.checked > was.audit.checked, 'and its own start-up checks come on top');
    assert.equal(now.audit.identical, now.audit.checked);
    await ask(two.url);
    const after = two.floor.status();
    assert.equal(after.served.chats, 2);
    assert.ok(after.seatCalls.total > was.seatCalls.total);
    assert.deepEqual(readHistory(path, C)!.seatCalls, was.seatCalls.calls, 'the file itself is only read');
  } finally { await two.close(); }
});

test('a file that is not there, broken, or about another model counts for nothing', () => {
  const good = readHistory(path, C)!, tell = (h: object) => { const p = `${path}.x`; writeFileSync(p, JSON.stringify(h)); return readHistory(p, C); };
  assert.equal(good.seatCalls.length, seatCount(C));
  assert.ok(tell(good));
  assert.equal(readHistory(`${path}.missing`, C), null);
  assert.equal(readHistory(path, { ...C, name: 'another' }), null);
  assert.equal(tell({ ...good, seatCalls: good.seatCalls.slice(1) }), null);
  assert.equal(tell({ ...good, identical: good.checked + 1 }), null);
  assert.equal(tell({ ...good, since: 'yesterday' }), null);
  assert.equal(tell({ ...good, served: { ...good.served, chats: -1 } }), null);
});

test('what was signed for a holder is kept, and never taken below what the holder itself can show', () => {
  const away = Keypair.generate().publicKey, here = Keypair.generate().publicKey, fresh = Keypair.generate().publicKey;
  const h = historyOf({ model: { name: C.name }, upSecs: 60, audit: { checked: 1, identical: 1 }, served: good0, seatCalls: { calls: [] }, second: { tab: 't', asked: 121, same: 121, todayMicro: '242' } },
    { holders: [{ node: away.toBase58(), calls: '121' }, { node: here.toBase58(), calls: '50' }, { node: fresh.toBase58(), calls: '0' }] }, Date.UTC(2026, 11, 24, 10));
  assert.equal(h.since, '2026-12-24T09:59:00.000Z');
  assert.deepEqual(h.second, { tab: 't', asked: 121, same: 121, calls: { [away.toBase58()]: '121', [here.toBase58()]: '50' }, today: { day: Date.UTC(2026, 11, 24) / 86_400_000, micro: '242' } });
  const rs = [{ address: away, calls: 0n, paid: 0n }, { address: here, calls: 70n, paid: 140n }, { address: fresh, calls: 0n, paid: 0n }] as Replica[];
  keepCalls(rs, h.second!.calls, (_, calls) => calls * 2n);
  assert.deepEqual(rs.map((r) => [r.calls, r.paid]), [[121n, 242n], [70n, 140n], [0n, 0n]]);
  keepCalls(rs, undefined, () => 1n);
  assert.equal(rs[0].calls, 121n);
});

const good0 = { chats: 0, tokens: 0, ms: 0, reusedTokens: 0, passes: 0, tried: 0, right: 0 };
