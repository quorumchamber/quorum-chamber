import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, subjects } from '../devtools/subjects-core.ts';

const texts = (rows: [string, number[][]][]) => ({ layers: 2, experts: 4, topK: 1, texts: rows.map(([topic, called]) => ({ topic, tokens: ['<s>', ...called.map(String)], experts: Buffer.from([[0, 0], ...called].flat()).toString('base64') })) });

test('every word is counted at the seat it called, and the start mark is not a word', () => {
  const [t] = count(texts([['A', [[1, 3], [1, 2]]]]));
  assert.equal(t.words, 2);
  assert.deepEqual([...t.calls], [0, 2, 0, 0, 0, 0, 1, 1]);
  assert.throws(() => count({ layers: 2, experts: 4, topK: 1, texts: [{ topic: 'A', tokens: ['<s>', 'x'], experts: Buffer.from([0]).toString('base64') }] }), /1 calls for 2 tokens/);
});

test('a seat has a subject only when every text of that subject calls it', () => {
  const both = subjects(count(texts([['A', [[1, 0], [1, 0]]], ['A', [[1, 1], [1, 1]]], ['B', [[2, 0], [2, 1]]], ['B', [[2, 0], [2, 1]]]])));
  assert.deepEqual(both.names, ['A', 'B']);
  assert.deepEqual(both.rate[1], [1, 0]);
  assert.equal(both.favorite[1], 0, 'both A texts call seat 1');
  assert.equal(both.favorite[2], 1);
  assert.equal(both.favorite[4], -1, 'one A text calls seat 4 and the other does not, and B calls it as often');
  assert.equal(both.favorite[3], -1, 'nobody calls seat 3');
});
