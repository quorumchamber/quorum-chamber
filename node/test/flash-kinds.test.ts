// devtools/flash-kinds.ts: which of GLM-4.7-Flash's seats mostly work for one kind of question.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KINDS, shares, specialists } from '../devtools/flash-kinds.ts';

const zero = () => new Array<number>(2944).fill(0);

test('eight short questions of each of three kinds', () => {
  assert.deepEqual(Object.keys(KINDS), ['code', 'poems', 'sums']);
  for (const qs of Object.values(KINDS)) { assert.equal(qs.length, 8); assert.equal(new Set(qs).size, 8); }
});

test('a seat is judged against how much each kind asked in all, so a talkative kind does not win by volume', () => {
  const a = zero(), b = zero();
  a[0] = 100; b[0] = 20; a[1] = 900; b[1] = 80; b[2] = 100;
  const x = shares({ code: { hits: a, words: 0, calls: 1000, asked: [] }, poems: { hits: b, words: 0, calls: 200, asked: [] } });
  assert.equal(x[0].calls, 120);
  assert.ok(Math.abs(x[0].by.code - 0.5) < 1e-9, 'a seat used in the same proportion by both kinds is split evenly');
  assert.ok(x[2].by.poems > 0.99);
  assert.deepEqual(x[3].by, { code: 0, poems: 0 });
});

test('a specialist does three quarters of its work for one kind and has enough calls to judge', () => {
  const a = zero(), b = zero();
  a[70] = 80; b[70] = 5; a[71] = 20; b[71] = 0; a[5] = 50; b[5] = 50; a[9] = 60; b[9] = 0;
  const sp = specialists({ code: { hits: a, words: 0, calls: 210, asked: [] }, poems: { hits: b, words: 0, calls: 55, asked: [] } });
  assert.deepEqual(sp.code.map((x) => [x.seat, x.layer, x.expert]), [[9, 0, 9], [70, 1, 6]], 'seat 71 has too few calls to judge');
  assert.deepEqual(sp.poems.map((x) => x.seat), [5], 'an even 50 and 50 leans to the kind that asked less in all');
});
