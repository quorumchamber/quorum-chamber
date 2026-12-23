import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kin } from '../devtools/kin.ts';

const rows = 16, cols = 64;
let seed = 7;
const rand = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 31 - 1; };
const table = () => Float32Array.from({ length: rows * cols }, rand);

test('a table that was only nudged keeps every row in its place', () => {
  const a = table(), b = a.map((v) => 3 * (v + 0.3 * rand())), k = kin(a, b, rows, cols);
  assert.deepEqual([...k.best], [...Array(rows).keys()]);
  for (let i = 0; i < rows; i++) assert.ok(k.own[i] > 0.9 && k.other[i] < 0.6, `${i}: ${k.own[i]} ${k.other[i]}`);
});

test('two rows that swapped places are found where they went', () => {
  const a = table(), b = a.slice();
  b.set(a.subarray(0, cols), 5 * cols); b.set(a.subarray(5 * cols, 6 * cols), 0);
  const k = kin(a, b, rows, cols);
  assert.equal(k.best[0], 5); assert.equal(k.best[5], 0); assert.equal(k.best[3], 3);
  assert.ok(k.own[0] < 0.6 && k.other[0] > 0.999);
});

test('a table made from nothing matches its own numbers no better than chance', () => {
  const k = kin(table(), table(), rows, cols);
  assert.ok([...k.best].filter((j, i) => i === j).length < 6);
});
