// What the page for sitting in without a wallet does with what the floor sends: words on a page, and a call into a fingerprint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { quantBatch } from '../src/real/arena.ts';
import { printOf, vectorOf } from '../src/real/guests.ts';
import { rootOf } from '../../web/src/lib/moe.ts';
import { Page, ROOT, SEATS, wish, work } from '../../web/src/lib/sit.ts';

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

test('a link names a seat, or the one beside a friend’s', () => {
  assert.deepEqual(wish('?seat=926'), { seat: 926, by: null });
  assert.deepEqual(wish('?by=926'), { seat: 927, by: 926 });
  assert.deepEqual(wish(`?by=${SEATS - 1}`), { seat: 0, by: SEATS - 1 });
  for (const bad of ['', '?seat=', '?seat=1024', '?seat=-1', '?seat=1.5', '?by=x', '?seat=99999']) assert.deepEqual(wish(bad), { seat: null, by: null });
});

test('the root the page checks seats against is the one its list of fingerprints has', async () => {
  const prints = new Uint8Array(readFileSync(new URL('../../web/public/olmoe.prints', import.meta.url)));
  assert.equal(prints.length, SEATS * 32);
  assert.deepEqual([...(await rootOf(prints))], [...ROOT]);
});
