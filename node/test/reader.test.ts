// The book the demo reads between questions: only while a holder is there to be paid for checking it, no faster than the day's
// money lasts, and never in front of a person.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { SeatPool, type Replica } from '../src/floor/pool.ts';
import { signer } from '../src/keys.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena } from '../src/real/arena.ts';
import { MoeRuntime, moeSeatBytes, moeWire } from '../src/real/holder.ts';
import { LocalExperts, expertLeaf, seatCount } from '../src/real/moe.ts';
import { Reader, STEP } from '../src/real/reader.ts';
import { SecondLook } from '../src/real/second.ts';
import { openSeats } from '../src/seat/open.ts';
import { Seat } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const DAY = 86_400_000;

/** A reader with a book of 1,000 tokens, holders on `here` of 1,024 seats, and a clock that the test turns. */
function desk(o: { here?: number; back?: number; dailyMicro?: bigint } = {}) {
  const s = { now: 5 * DAY, here: o.here ?? 64, back: o.back ?? 0, spent: false, busy: false, asked: 0, read: [] as { n: number; first: boolean; from: number }[], onRead: () => {} };
  const look = { o: { dailyMicro: o.dailyMicro ?? 1_000_000n }, price: 2, get asked() { return s.asked; }, get spent() { return s.spent; }, reach: () => ({ here: s.here, back: s.back }), done: async () => {} };
  const reader = new Reader({
    title: 'A book', tokens: Array.from({ length: 1000 }, (_, i) => i), say: (t) => t.map((i) => (i % 10 === 9 ? `w${i}. ` : `w${i} `)).join(''), perToken: 128, seats: 1024, now: () => s.now, busy: () => s.busy,
    look: () => look as unknown as SecondLook, read: async (t, first) => { s.read.push({ n: t.length, first, from: t[0] }); s.asked += (t.length * 128 * s.here) / 1024; s.onRead(); },
  });
  return { s, reader };
}

test('a holder who just sat down gets the first two cents at once, and after that nine tenths of the day\'s money', async () => {
  const { s, reader } = desk();
  let ticks = 0;
  while (await reader.turn()) ticks++;
  const first = s.asked * 2;
  assert.ok(first > 19_000 && first <= 20_000, `${first}`);
  assert.ok(ticks <= 12, `${ticks} turns`);
  for (let t = 0; t < DAY; t += 10_000) { s.now += 10_000; await reader.turn(); }
  const day = s.asked * 2 - first;
  assert.ok(day > 880_000 && day <= 900_000, `${day}`);
});

test('with every seat taken a word costs sixteen times as much, and the day costs the same', async () => {
  const { s, reader } = desk({ here: 1024 });
  for (let t = 0; t < DAY; t += 10_000) { s.now += 10_000; await reader.turn(); }
  assert.ok(s.asked * 2 > 860_000 && s.asked * 2 <= 930_000, `${s.asked * 2}`);
});

test('nobody there, nothing left or somebody asking: the book stays shut', async () => {
  const { s, reader } = desk({ here: 0 });
  assert.deepEqual([await reader.turn(), reader.on], [0, false]);
  s.here = 64; s.spent = true;
  assert.deepEqual([await reader.turn(), reader.on], [0, false]);
  s.spent = false; s.busy = true;
  assert.equal(await reader.turn(), 0);
  s.busy = false; s.onRead = () => { s.busy = true; };
  assert.equal(await reader.turn(), STEP, 'a question in the middle of a page');
  assert.equal(s.read.length, 1);
});

test('a machine that went quiet is asked with a few words, not with a page', async () => {
  const { s, reader } = desk({ here: 0, back: 64 });
  assert.equal(await reader.turn(), 8);
  assert.deepEqual([s.read.length, reader.on], [1, false]);
});

test('it reads on where it stopped, forgets after a while, and starts over at the end', async () => {
  const { s, reader } = desk({ here: 1 });
  for (let i = 0; i < 9; i++) await reader.turn();
  assert.deepEqual(s.read.slice(0, 3).map((r) => r.from), [0, 16, 32]);
  const firsts = s.read.flatMap((r, i) => (r.first ? [i] : []));
  assert.deepEqual(firsts.slice(0, 2), [0, 32], '512 words in mind');
  assert.equal(s.read.reduce((n, r) => n + r.n, 0) % 1000, reader.at);
  assert.ok(s.read.some((r, i) => i && r.from === 0), 'the end of the book');
});

test('the line it is on is a sentence and not a piece of one', async () => {
  const { s, reader } = desk({ here: 1 });
  assert.deepEqual(reader.view(), { title: 'A book', at: 0, on: false, line: '' });
  s.onRead = () => { s.busy = s.read.length === 6; };
  await reader.turn();
  const v = reader.view();
  assert.deepEqual([v.at, v.on, v.line], [0.096, true, 'w80 w81 w82 w83 w84 w85 w86 w87 w88 w89. w90 w91 w92 w93 w94 w95'.slice(v.line.startsWith('w90') ? 41 : 0)]);
});

test('the book is the whole book and nothing else', () => {
  const text = readFileSync(new URL('../src/real/carol.txt', import.meta.url), 'utf8');
  assert.ok(text.startsWith("STAVE I: MARLEY'S GHOST\n\nMarley was dead: to begin with."));
  assert.ok(text.trimEnd().endsWith('God bless Us, Every One!'));
  assert.equal(text.match(/gutenberg|copyright|https?:|\r/i), null);
});

test('a floor reads to a holder, pays for it, counts none of it as an answer, and says the same words as a floor without a book', async () => {
  const a = new Arena(), own = new LocalExperts(a, C), source = new Random(), all = [...Array(seatCount(C)).keys()], temp = () => mkdtempSync(join(tmpdir(), 'quorum-reader-'));
  await own.load(source, all);
  const leaves = all.map((s) => expertLeaf(a, own.held.get(s)!)), site = await serveFiles({ '/prints': Buffer.concat(leaves) });
  const model = { name: C.name, weightsRoot: merkleTree(leaves).root, layers: C.layers, denseLayers: 0, experts: C.experts, expertBytes: moeSeatBytes(C) };
  const runtime = await openSeats({ model, seats: all.filter((s) => s % 2 === 0), dir: temp(), memory: 1e9, printsUrl: `${site.base}/prints`, demo: { c: C, source } }) as MoeRuntime;
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, node = Keypair.generate().publicKey, price = 2_000_000n;
  const seat = new Seat({
    runtime, node, pricePerMCalls: price, creditMicro: 20_000n, store: join(temp(), 's.json'),
    chain: { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 10n ** 9n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n },
  });
  const replica: Replica = { address: node, authority: node, endpoint: await seat.listen(), seats: new Set(runtime.seats), frontCount: 0, holdings: null, label: 'one', calls: 0n, paid: 0n };
  const pool = new SeatPool<MoeRuntime>({ wire: moeWire(C), tab, sign: signer(session.secretKey), pricePerMCalls: price, rateBp: 0, creditMicro: 20_000n, replicas: [replica] });
  const look = new SecondLook({ pool, share: 1, dailyMicro: 1_000_000n, truth: async () => assert.fail('they agree') });
  const second = async () => ({ look, pool, meet: async () => {}, view: () => ({ asked: look.asked }), who: () => null, close: () => pool.close() }) as never;
  const chat = async (url: string) => { const text = await (await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'who reads?', maxTokens: 16, seed: 's' }) })).text(); return text.match(/"fingerprint":"(\w+)"/)![1]; };

  const plain = await randomChamber(), known = await chat(plain.url);
  await plain.close();
  const room = await randomChamber({ second, book: { title: 'A Christmas Carol', text: 'Marley was dead: to begin with. There is no doubt whatever about that. '.repeat(40), everyMs: 50 } });
  try {
    for (let i = 0; i < 200 && !(look.asked >= 500 && room.floor.reader?.on); i++) await new Promise((go) => setTimeout(go, 25));
    assert.ok(look.asked >= 500, `${look.asked} calls`);
    const st = room.floor.status() as unknown as { served: { chats: number; tokens: number }; seatCalls: { total: number }; reading: { title: string; at: number; on: boolean; line: string } };
    assert.deepEqual([st.served.chats, st.served.tokens, st.seatCalls.total], [0, 0, 0]);
    assert.deepEqual([st.reading.title, st.reading.on, st.reading.at > 0, st.reading.line.length > 0], ['A Christmas Carol', true, true, true]);
    assert.equal(await chat(room.url), known, 'reading in between must not change a word');
    await look.done();
    const ledger = [...seat.ledgers.values()][0];
    assert.deepEqual([look.same, look.caught], [look.asked, 0]);
    assert.equal(ledger.calls, BigInt(look.asked));
    assert.equal(ledger.best!.cumulative, (ledger.calls * price) / 1_000_000n);
  } finally {
    await room.close(); await seat.close(); await site.close();
  }
});
