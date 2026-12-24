import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const lib = '../../web/src/lib/awake.ts';
const { MOST_EACH, enough, machines, nobodyThere, wordsRight } = await import(lib);

test('half the machines off: one to a seat leaves half the seats empty, four leave one in sixteen', () => {
  assert.equal(nobodyThere(0.5, 1), 0.5);
  assert.equal(nobodyThere(0.5, 4), 1 / 16);
  assert.equal(nobodyThere(0.5, 4) * 19_200, 1_200);
});

test('the fewest holders on a seat is just enough, never one more', () => {
  for (let away = 0; away <= 75; away += 5) {
    const p = away / 100, each = enough(p);
    assert.ok(nobodyThere(p, each) <= 0.1 + 1e-9, `${away}%`);
    if (each > 1) assert.ok(nobodyThere(p, each - 1) > 0.1, `${away}% needs fewer`);
  }
  assert.equal(enough(0.5), 4);
});

test('words right are the measured ones where we measured, and in between everywhere else', () => {
  const { rooms } = JSON.parse(readFileSync(new URL('../../docs/olmoe/empty.json', import.meta.url), 'utf8')) as { rooms: { empty: number; cope: string; right: number }[] };
  for (const r of rooms.filter((r) => r.cope === 'next best')) assert.equal(wordsRight(r.empty), r.right);
  let last = Infinity;
  for (let e = 0; e <= 0.75; e += 0.01) { const w = wordsRight(e); assert.ok(w <= last && w >= 22 && w <= 501); last = w; }
});

test('the drawing closes the share of machines it says, and lands near the arithmetic', () => {
  const seats = 256, at = machines(seats);
  assert.equal(at.length, seats * MOST_EACH);
  for (const p of [0.25, 0.5, 0.75]) {
    for (let j = 0; j < MOST_EACH; j++) assert.equal(Array.from({ length: seats }, (_, i) => at[i * MOST_EACH + j]).filter((v) => v < p).length, seats * p);
    for (const each of [1, 2, 3, 4]) {
      const empty = Array.from({ length: seats }, (_, i) => i).filter((i) => Array.from({ length: each }, (_, j) => at[i * MOST_EACH + j]).every((v) => v < p)).length, want = nobodyThere(p, each) * seats;
      assert.ok(Math.abs(empty - want) <= Math.max(3, 3 * Math.sqrt(want)), `${p} away, ${each} each: ${empty} drawn, ${want} expected`);
    }
  }
});
