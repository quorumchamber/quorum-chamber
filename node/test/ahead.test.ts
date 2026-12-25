import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ahead, followed, printOf, Usual } from '../src/ahead.ts';
import { table } from './usual-table.ts';

test('it guesses what followed the last time the same words were said', () => {
  assert.deepEqual(followed([1, 2, 3, 4, 5, 9, 1, 2, 3], 2), [4, 5]);
  assert.deepEqual(followed([1, 2, 3, 4, 9, 1, 2, 3, 5, 9, 1, 2, 3], 1), [5], 'the latest copy, when several are as long');
  assert.deepEqual(followed([7, 1, 2, 3, 4, 9, 8, 1, 2, 3, 5, 9, 7, 1, 2, 3], 1), [4], 'a longer copy before a later one');
  assert.deepEqual(followed([4, 5, 6, 4, 5, 6], 7), [4, 5, 6, 4, 5, 6, 4], 'a refrain goes on');
  assert.deepEqual(followed([1, 2, 3, 9, 2, 3], 4), [], 'two words in a row are too few');
  for (const few of [[], [1], [1, 1, 1]]) assert.deepEqual(followed(few, 4), []);
});

test('it tries more while it is right, and sits out when it is not', () => {
  const again = [1, 2, 3, 1, 2, 3], a = new Ahead(8), sizes = () => a.guess(again, 100).length;
  assert.equal(sizes(), 4); a.learn(4, 4);
  assert.equal(sizes(), 8); a.learn(8, 8);
  assert.equal(sizes(), 8); a.learn(8, 2);
  assert.equal(sizes(), 2); a.learn(2, 0);
  assert.deepEqual([sizes(), sizes()], [0, 1]); a.learn(1, 0);
  assert.deepEqual([sizes(), sizes(), sizes()], [0, 0, 1]); a.learn(1, 1);
  assert.equal(sizes(), 2);
  assert.equal(a.guess(again, 1).length, 1, 'never past the end of the answer');
  assert.deepEqual(a.tally, { passes: 6, tried: 24, right: 15 });
  assert.deepEqual(new Ahead(0).guess(again, 100), []);
});

test('the print of some tokens is the one the table was counted with', () => {
  // devtools/ngram/build.py: one([5, 1000, 50279, 7, 12], n) for n = 1, 2, 5
  assert.deepEqual([1, 2, 5].map((n) => { const [a, b] = printOf([5, 1000, 50279, 7, 12], n); return a * 2 ** 32 + b; }), [21_489_282_903_562, 140_093_757_749_892, 235_469_373_113_683]);
});

test('it goes on with what usually comes next, as long as that is likely enough', () => {
  const u = new Usual(table([[[1], 2, 0.9], [[2], 3, 0.8], [[3], 4, 0.7], [[1, 2], 5, 0.6], [[9], 1, 0.2]]));
  assert.equal(u.size, 5);
  assert.equal(u.next([7, 1])!.token, 2);
  assert.equal(u.next([1, 2])!.token, 5, 'more tokens in a row know better');
  assert.equal(u.next([8, 2])!.token, 3);
  assert.equal(u.next([77]), null);
  assert.deepEqual(new Ahead(8, u).guess([8, 2], 100), [3, 4], '0.8, then 0.56, then nothing known');
  assert.deepEqual(new Ahead(8, u).guess([8, 1], 100), [2, 5], '0.9 and 0.54');
  assert.deepEqual(new Ahead(1, u).guess([8, 2], 100), [3]);
  assert.deepEqual(new Ahead(8, u).guess([8, 2], 1), [3], 'never past the end of the answer');
  assert.deepEqual(new Ahead(8, u).guess([9], 100), [], 'one in five is not worth the calls');
  assert.deepEqual(new Ahead(8, u).guess([30, 31, 32, 33, 34, 30, 31, 32, 33], 1), [34], 'and it still sees that the conversation repeats itself');
  assert.throws(() => new Usual(new Uint8Array(400_000)), /not a table/);
});

test('a copy that misleads is believed less', () => {
  const u = new Usual(table([[[33], 40, 0.55]])), a = new Ahead(8, u), again = [30, 31, 32, 33, 34, 30, 31, 32, 33];
  assert.equal(a.guess(again, 1)[0], 34);
  a.learn(1, 0);
  assert.equal(a.guess(again, 1)[0], 40, 'the table is asked instead');
});
