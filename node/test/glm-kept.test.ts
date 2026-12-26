import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Kept } from '../src/glm/kept.ts';
import type { Begun } from '../src/glm/live.ts';

const USER = 1, ANSWER = 2;
/** A conversation with memory for `room` tokens. */
const talk = (tokens: number[], room = tokens.length): Begun => ({ tokens, pasts: [{ count: tokens.length, room }] });
/** A question of ten words, each its own token, from `first` on. */
const asks = (first: number, n = 10) => [USER, ...Array.from({ length: n }, (_, i) => first + i), ANSWER];
const fresh = (forMs?: number) => new Kept(new Set([USER, ANSWER]), forMs);
/** Whether a conversation is still there to go on from. */
const has = (k: Kept, t: Begun) => k.from([...t.tokens, USER, 5, ANSWER], 0, 999)?.begun === t;

test('a question goes on from the kept one that shares the most, up to a whole message or any word of the answer', () => {
  const k = fresh(), a = talk([...asks(100), 7, 8, 9]), b = talk([...asks(200), 7]);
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
  assert.deepEqual([k.size, k.room], [2, 28]);
});

test('memory somebody needs is given up, the oldest first, and the one to go on from is taken over rather than read again', () => {
  const k = fresh(), [a, b, c] = [100, 200, 300].map((first) => talk([...asks(first), 7], 20));
  k.put(a, 12); k.put(b, 12); k.put(c, 12);
  assert.equal(k.from(asks(900), 0, 45), undefined);
  assert.deepEqual([a, b, c].map((t) => has(k, t)), [false, true, true]);
  assert.deepEqual(k.from([...asks(200), 7, USER, 5, ANSWER], 0, 25), { begun: b, count: 13, last: false }, 'the other one makes room');
  assert.deepEqual([b, c].map((t) => has(k, t)), [true, false]);
  assert.deepEqual(k.from([...asks(200), 7, USER, 5, ANSWER], 0, 15), { begun: b, count: 13, last: true }, 'and here nothing else can');
  assert.deepEqual([k.size, k.room], [0, 0], 'whoever took it has it alone');
});

test('a conversation that went on takes the place of its beginning, and none outlives its time', async () => {
  const k = fresh(20), a = talk([...asks(100), 7]), more = talk([...asks(100), 7, ...asks(300), 8]), other = talk(asks(500));
  k.put(a, 12); k.put(other, 12); k.put(more, 25);
  assert.deepEqual([k.size, k.room, has(k, more), has(k, other)], [2, more.tokens.length + other.tokens.length, true, true]);
  await new Promise((ok) => setTimeout(ok, 60));
  assert.deepEqual([k.size, k.room], [0, 0]);
  k.put(talk(asks(600)), 12); k.clear();
  assert.equal(k.size, 0);
});
