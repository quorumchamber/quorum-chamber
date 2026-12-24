import { test } from 'node:test';
import assert from 'node:assert/strict';
const lib = '../../web/src/lib/lineUp.ts';
const { CALLS_A_WORD, lineUp, pace, ticks } = await import(lib);

test('seats stand from the quietest to the busiest, ties in seat order', () => {
  const l = lineUp([5, 1, 9, 1]);
  assert.deepEqual(l.order, [1, 3, 0, 2]);
  assert.equal(l.least, 1);
  assert.equal(l.middle, 5);
  assert.equal(l.most, 9);
  assert.equal(l.called, 4);
});

test('words come from the calls: 128 for each', () => {
  assert.equal(CALLS_A_WORD, 128);
  assert.equal(lineUp(new Array(1024).fill(10)).words, 80);
});

test('a seat nobody called is counted as such, not as part of the row', () => {
  const l = lineUp([0, 4, 0, 4]);
  assert.equal(l.called, 2);
  assert.equal(l.least, 0);
  assert.equal(pace(0, 100), 'not called yet');
});

test('a pace reads as words between calls', () => {
  assert.equal(pace(101, 6696), 'every 66 words');
  assert.equal(pace(2692, 6696), 'every 2.5 words');
  assert.equal(pace(1000, 3000), 'every 3 words');
  assert.equal(pace(1000, 1000), 'every single word');
});

test('grid lines are round, few and below the tallest bar', () => {
  assert.deepEqual(ticks(2692), [1000, 2000]);
  assert.deepEqual(ticks(101), [50, 100].filter((v) => v < 101 * 0.98));
  for (const most of [4, 9, 37, 101, 999, 2692, 48_000]) {
    const t = ticks(most);
    assert.ok(t.length >= 1 && t.length <= 4, `${most}: ${t}`);
    assert.ok(t.every((v: number) => v < most));
  }
  assert.deepEqual(ticks(0), []);
});
