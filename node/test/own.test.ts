import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packMoeSeat } from '../src/real/holder.ts';
import { seatCount } from '../src/real/moe.ts';
import { ownFrom, type OwnCall } from '../src/real/own.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { MoeSeats, partNames, tensorOf } = await site('moe.ts'), { work } = await site('sit.ts'), { covered, hues, offer, wordAt } = await site('own.ts');
const S = { name: C.name, hidden: C.hidden, inter: C.inter, layers: C.layers, experts: C.experts }, source = new Random();

const N = seatCount(C);
type Tok = { i: number; text: string; e: number[][]; pass?: [number, number]; own?: OwnCall[] };

test('a question names at most four seats that are there', () => {
  assert.equal(ownFrom(C, undefined), undefined);
  assert.equal(ownFrom(C, []), undefined);
  assert.deepEqual(ownFrom(C, [3, 9, 3]), [3, 9]);
  for (const bad of [[N], [-1], [1.5], ['4'], [1, 2, 3, 4, 5], 7, { 0: 1 }, null]) assert.throws(() => ownFrom(C, bad), /own is a list of at most 4 seats, 0 to 63/);
});

test("the asker's seats get every call of the answer's words and nothing else, and the answer stays the same", async () => {
  const { floor, url, close } = await randomChamber();
  try {
    const ask = async (body: object) => {
      const res = await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'aaaa bbbb aaaa bbbb aaaa bbbb', maxTokens: 24, seed: 's', temperature: 0, ...body }) }), text = await res.text();
      return { status: res.status, text, events: text.split('\n\n').filter((b) => b.startsWith('event: ')).map((b) => ({ name: b.slice(7, b.indexOf('\n')), data: JSON.parse(b.slice(b.indexOf('data: ') + 6)) })) };
    };
    const toks = (r: Awaited<ReturnType<typeof ask>>) => r.events.filter((e) => e.name === 'token').map((e) => e.data as Tok), done = (r: Awaited<ReturnType<typeof ask>>) => r.events.find((e) => e.name === 'done')!.data;
    const plain = await ask({}), often = new Map<number, number>();
    assert.ok(toks(plain).every((t) => !t.own) && plain.events.find((e) => e.name === 'start')!.data.own === undefined);
    for (const t of toks(plain)) t.e.forEach((row, l) => row.forEach((e) => often.set(l * C.experts + e, (often.get(l * C.experts + e) ?? 0) + 1)));
    const seats = [...often].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s]) => s);
    const own = await ask({ own: seats }), start = own.events.find((e) => e.name === 'start')!.data;
    assert.deepEqual(start.own, seats);
    assert.equal(done(own).fingerprint, done(plain).fingerprint);
    assert.deepEqual(toks(own).map(({ text, e }) => [text, e]), toks(plain).map(({ text, e }) => [text, e]));
    let calls = 0;
    for (const t of toks(own)) {
      const want = seats.filter((s) => t.e[Math.floor(s / C.experts)].includes(s % C.experts));
      assert.deepEqual((t.own ?? []).map(([s]) => s).sort((x, y) => x - y), want.sort((x, y) => x - y), `word ${t.i}`);
      calls += want.length;
    }
    assert.ok(calls >= 20, `${calls} calls`);
    assert.ok(own.events.filter((e) => e.name !== 'token' && e.name !== 'start').every((e) => !('own' in e.data)), 'nothing of the question');
    // What the asker's browser does with them: the same math, on its own copy of the seats.
    const tab = new MoeSeats(S);
    for (const seat of seats) tab.sit(seat, packMoeSeat(await Promise.all((partNames as string[]).map((p) => source.read(tensorOf(S, seat, p)))), C));
    for (const t of toks(own)) for (const [seat, x, right] of t.own ?? []) assert.equal((await work(tab, seat, [t.i, 0, x]))[1], right, `word ${t.i}, seat ${seat}`);
    assert.equal(floor.status().own, 4);
    assert.equal((await ask({ own: [N] })).status, 400);
    assert.match((await ask({ own: 'all' })).text, /own is a list/);
  } finally {
    await close();
  }
});

test('a word takes the color of the first seat that worked on any part of it', () => {
  const texts = ['The', ' light', 'house', ' stays', '\n\n', 'on', '.', ''];
  assert.deepEqual(wordAt(texts), [0, 1, 1, 2, -1, 3, 3, -1]);
  assert.deepEqual(hues(texts, [null, null, 7, null, 9, null, 9, 7]), [null, 7, 7, null, null, 9, 9, null]);
});

test('the seat to take next adds the most words, and the first one leaves some for others', () => {
  const tok = (text: string, ...e: number[]) => ({ text, e: [e], m: [], ms: 0 });
  // Seat 1 is in all of them, seat 2 in three, seat 3 in two that seat 2 doesn't have.
  const toks = [tok('one', 1, 2), tok(' two', 1, 2), tok(' three', 1, 2), tok(' four', 1, 3), tok(' fi', 1, 3), tok('ve', 1, 4)];
  assert.deepEqual(covered(toks, [2]), { words: 5, mine: 3 });
  assert.deepEqual(offer(toks, []), { seat: 2, words: 5, mine: 3 });
  assert.deepEqual(offer(toks, [2]), { seat: 1, words: 5, mine: 5 });
  assert.equal(offer(toks, [1]), null);
  assert.deepEqual(offer([tok('Yes', 5, 6)], []), { seat: 5, words: 1, mine: 1 });
  assert.equal(offer([tok(' ', 5)], []), null);
});
