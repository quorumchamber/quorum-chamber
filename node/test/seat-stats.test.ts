import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countSeatCalls, seatStats } from '../src/real/seat-stats.ts';

test('every seat a token routes to in every layer gets one call', () => {
  const calls = new Array(8).fill(0);
  countSeatCalls(calls, [
    [{ seats: [0, 1] }, { seats: [4, 5] }],
    [{ seats: [0, 2] }, { seats: [4, 7] }],
  ]);
  assert.deepEqual(calls, [2, 1, 1, 0, 2, 1, 0, 1]);
});

test('seats outside the chamber are ignored rather than growing the array', () => {
  const calls = new Array(4).fill(0);
  countSeatCalls(calls, [[{ seats: [3, 4, -1] }]]);
  assert.deepEqual(calls, [0, 0, 0, 1]);
});

test('the busiest 5% share is measured over the hottest seats, not the first ones', () => {
  const calls = new Array(40).fill(1);
  calls[30] = 41;
  calls[7] = 21;
  const s = seatStats(calls);
  assert.equal(s.total, 100);
  assert.equal(s.called, 40);
  assert.equal(s.busiest.seats, 2);
  assert.equal(s.busiest.calls, 62);
  assert.equal(s.busiest.share, 0.62);
});

test('a floor that served nothing reports no share instead of 0%', () => {
  const s = seatStats(new Array(1024).fill(0));
  assert.equal(s.total, 0);
  assert.equal(s.busiest.seats, 51);
  assert.equal(s.busiest.share, null);
});
