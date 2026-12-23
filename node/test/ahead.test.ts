import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ahead, followed } from '../src/glm/ahead.ts';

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
