import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Kept } from '../src/glm/kept.ts';
import type { Begun } from '../src/glm/live.ts';

const USER = 1, ANSWER = 2, closed: string[] = [];
/** A conversation with memory for `room` tokens that says when it is let go of. */
const talk = (name: string, tokens: number[], room = tokens.length): Begun => ({ tokens, pasts: [{ count: tokens.length, room, past: { look: () => new Float64Array(), copy: () => {}, close: () => closed.push(name) } }] });
/** A question of ten words, each its own token, from `first` on. */
const asks = (first: number, n = 10) => [USER, ...Array.from({ length: n }, (_, i) => first + i), ANSWER];
const fresh = (forMs?: number) => { closed.length = 0; return new Kept(new Set([USER, ANSWER]), forMs); };

test('a question goes on from the kept one that shares the most, up to a whole message or any word of the answer', () => {
  const k = fresh(), a = talk('a', [...asks(100), 7, 8, 9]), b = talk('b', [...asks(200), 7]);
  k.put(a, 12); k.put(b, 12);
  assert.deepEqual(k.from([...asks(100), 7, 8, 9, USER, 5, ANSWER], 0, 99), { begun: a, count: 15, last: false });
  assert.deepEqual(k.from([...asks(100), 7, 8, 5], 0, 99), { begun: a, count: 14, last: false });
  assert.deepEqual(k.from([...asks(200), 9, 9], 0, 99), { begun: b, count: 12, last: false });
  // The same question again: the model has to read its last token to say the next.
  assert.equal(k.from(asks(100), 0, 99), undefined);
  // A question that begins like another one by chance starts from nothing, however long it follows it.
  assert.equal(k.from([...asks(100).slice(0, 11), 55, ANSWER], 0, 99), undefined);
  assert.equal(k.from([USER, ...asks(100).slice(1, 9), ANSWER], 0, 99), undefined);
  // Nor is it worth it for a token or two more than the intro.
  assert.equal(k.from([...asks(100), 7, 8, 5], 10, 99), undefined);
  assert.deepEqual([k.size, k.room, closed], [2, 28, []]);
});

test('memory somebody needs is given up, the oldest first, and the one to go on from is taken over rather than read again', () => {
  const k = fresh(), [a, b, c] = ['a', 'b', 'c'].map((n, i) => talk(n, [...asks(100 * (i + 1)), 7], 20));
  k.put(a, 12); k.put(b, 12); k.put(c, 12);
  assert.equal(k.from(asks(900), 0, 45), undefined);
  assert.deepEqual([k.size, closed], [2, ['a']]);
  assert.deepEqual(k.from([...asks(200), 7, USER, 5, ANSWER], 0, 25), { begun: b, count: 13, last: false }, 'the other one makes room');
  assert.deepEqual([k.size, closed], [1, ['a', 'c']]);
  assert.deepEqual(k.from([...asks(200), 7, USER, 5, ANSWER], 0, 15), { begun: b, count: 13, last: true }, 'and here nothing else can');
  assert.deepEqual([k.size, k.room, closed], [0, 0, ['a', 'c']], 'whoever took it closes it');
});

test('a conversation that went on takes the place of its beginning, and none outlives its time', async () => {
  const k = fresh(20), a = talk('a', [...asks(100), 7]), more = talk('more', [...asks(100), 7, ...asks(300), 8]), other = talk('other', asks(500));
  k.put(a, 12); k.put(other, 12); k.put(more, 25);
  assert.deepEqual([k.size, closed], [2, ['a']]);
  await new Promise((ok) => setTimeout(ok, 60));
  assert.deepEqual([k.size, closed.sort()], [0, ['a', 'more', 'other']]);
  k.put(talk('last', asks(600)), 12); k.clear();
  assert.deepEqual([k.size, closed.at(-1)], [0, 'last']);
});
