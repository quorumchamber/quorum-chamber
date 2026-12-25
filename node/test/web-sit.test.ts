// What the page for sitting in without a wallet does with what the floor sends: words on a page, and a call into a fingerprint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { quantBatch } from '../src/real/arena.ts';
import { printOf, vectorOf } from '../src/real/guests.ts';
import { rootOf } from '../../web/src/lib/moe.ts';
import { part, cover, share, tint, WARM, arrived, Page, ROOT, SEATS, wish, work } from '../../web/src/lib/sit.ts';

test('tokens become words, and an empty line begins a paragraph', () => {
  const p = new Page(), said = ['Mar', 'ley', ' was', ' dead', ':', ' to begin', ' with', '.', '\n', '\n', 'Old', ' Mar', 'ley\nwas', ' as', ' dead'];
  said.forEach((t, i) => p.add(100 + i, t));
  assert.deepEqual(p.all.map((x) => x.words.map((w) => w.text)), [['Marley', 'was', 'dead:', 'to', 'begin', 'with.'], ['Old', 'Marley', 'was', 'as', 'dead']]);
  assert.deepEqual(p.all[0].words[0], { from: 100, to: 102, text: 'Marley' });
  assert.deepEqual(p.all[0].words[2], { from: 103, to: 105, text: 'dead:' });
  p.add(200, '.\n\n');
  p.add(201, 'Mind');
  p.add(202, '!');
  assert.deepEqual(p.all.at(-1)!.words, [{ from: 201, to: 203, text: 'Mind!' }]);
  assert.equal(p.all.length, 3);
  assert.equal(new Set(p.all.map((x) => x.key)).size, 3);
});

test('only the last paragraphs stay, and a picture begins with a sentence', () => {
  const p = new Page(2);
  ['One.', '\n\n', 'Two.', '\n\n', 'It', ' was', ' cold', '.', ' He', ' knew', ' it', ' was', ' so', '.'].forEach((t, i) => p.add(i, t));
  assert.deepEqual(p.all.map((x) => x.words[0].text), ['Two.', 'It']);
  assert.equal(p.tail(8).map((w) => w.text).join(' '), 'He knew it was so.');
  assert.equal(p.tail(3).map((w) => w.text).join(' '), 'it was so.');
});

test('a call is worked out on what the floor sent and comes back as its fingerprint', async () => {
  const x = quantBatch([Float64Array.of(0.5, -1, 0.25, 0), Float64Array.of(1, 2, 3, 4)], 4), asked: [number[], Uint8Array][] = [], out = Uint8Array.of(1, 2, 3, 4);
  const got = await work({ answer: (seats: number[], bytes: Uint8Array) => { asked.push([seats, bytes]); return out; } } as never, 926, [77, 3, vectorOf(x, 1).toString('base64')]);
  assert.deepEqual(got, [77, printOf(out)]);
  assert.deepEqual(asked[0][0], [926]);
  assert.deepEqual(Buffer.from(asked[0][1]), vectorOf(x, 1));
  assert.equal(await work({ answer: () => null } as never, 1, [1, 0, '']), null);
});

test('how much of the book has a color is never rounded to nothing or to all of it', () => {
  assert.deepEqual([[0, 28435], [1, 28435], [29, 28435], [882, 28435], [7800, 28435], [28434, 28435], [28435, 28435]].map(([a, b]) => part(a, b)), ['0%', 'less than 0.1%', '0.1%', '3.1%', '27%', '99%', '100%']);
});

test('a link names a seat, or the one a friend sat in', () => {
  assert.deepEqual(wish('?seat=926'), { seat: 926, by: null, test: false });
  assert.deepEqual(wish('?by=1023&test'), { seat: null, by: 1023, test: true });
  for (const bad of ['', '?seat=', '?seat=1024', '?seat=-1', '?seat=1.5', '?by=x', '?seat=99999']) assert.deepEqual(wish(bad), { seat: null, by: null, test: false });
});

test('the root the page checks seats against is the one its list of fingerprints has', async () => {
  const prints = new Uint8Array(readFileSync(new URL('../../web/public/olmoe.prints', import.meta.url)));
  assert.equal(prints.length, SEATS * 32);
  assert.deepEqual([...(await rootOf(prints))], [...ROOT]);
});

test('somebody sitting down is said once, and never about yourself or about those who were there first', () => {
  const at = (...seats: number[]) => ({ now: seats.length, seats });
  assert.equal(arrived(null, at(5, 9), 1), null);
  assert.equal(arrived(at(5), at(5), 1), null);
  assert.equal(arrived(at(5, 9), at(5), 1), null);
  assert.equal(arrived(at(5), at(5, 7), 7), null);
  assert.equal(arrived(at(5), at(5, 1012), 7), 'Somebody just sat down in seat 1,012.');
  assert.equal(arrived(at(), { now: 1, seats: [3, 4, 8] }, null), 'Seat 3 and 2 more just filled.');
});

test('the strip has a color for each word somebody worked on, their own first', () => {
  const word = (from: number, to = from + 1) => ({ from, to, text: 'w' }), words = [word(0), word(1), word(2, 4), word(4), word(5), word(6)];
  assert.deepEqual(cover(words, 1, 402, new Set([3, 5]), new Map([[2, 7], [4, 9], [0, 9]])), { seats: [null, 402, 9, 402, null], mine: 0.4, all: 0.6 });
  assert.deepEqual(cover(words, 0, null, new Set([3]), new Map([[3, 7]]), 4), { seats: [7, null, null, null], mine: 0, all: 0.25 }, 'somebody who only looks has none of their own');
  assert.deepEqual(cover([], 0, 1, new Set(), new Map()), { seats: [], mine: 0, all: 0 });
});

test('others get warm colors of their own, and a color comes free when its seat is left', () => {
  const got = new Map<number, number>(), four = [7, 9, 11, 13].map((s, i, all) => tint(got, all.slice(0, i), s));
  assert.deepEqual(four, WARM.slice(0, 4));
  assert.equal(tint(got, [7, 9, 11, 13], 15), WARM[4]);
  assert.equal(tint(got, [7, 11, 13], 17), WARM[1], 'seat 9 has gone');
  assert.equal(tint(got, [], 9), WARM[1], 'its words keep their color');
});

test('a word that went to several people is given to whoever has the fewest', () => {
  const did = new Map<number, number>();
  assert.deepEqual(share([[0, 7], [0, 9], [1, 7], [1, 9], [2, 7], [3, 9], [3, 11]], did), [[0, 7], [1, 9], [2, 7], [3, 11]]);
  assert.deepEqual(share([[0, 7], [0, 11]], did), [[0, 11]], 'the count goes on');
  assert.deepEqual(share([], did), []);
});
