import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROW } from '../../web/src/data/row-0.ts';
import { add, asStored, shuffled, terms, weights16 } from '../../web/src/lib/order.ts';
import { madeUpInput } from '../../web/src/lib/trial.ts';
import { packMatrix } from '../src/glm/pack4.ts';
import { SeatMemory, matmulQ4, placeMatrix, sumsJs } from '../src/glm/q4.ts';
import { quantBatch } from '../src/real/arena.ts';

const row = weights16(new Uint16Array(Uint8Array.from(Buffer.from(ROW, 'base64')).buffer)), input = madeUpInput(), t = terms(row, input);

test('whole numbers come to one total in any order, and 32-bit fractions do not', () => {
  const all = [asStored(6144), ...Array.from({ length: 40 }, () => shuffled(6144))].map((o) => { assert.equal(new Set(o).size, 6144); return add(t, o); });
  assert.equal(new Set(all.map((a) => a.whole)).size, 1);
  assert.ok(new Set(all.map((a) => a.fraction)).size > 5);
  assert.ok(Number.isSafeInteger(all[0].whole) && t.wholes.reduce((a, b) => a + Math.abs(b), 0) < 2 ** 43);
});

test('that whole number is the one a seat adds up, in WebAssembly and in plain JavaScript', () => {
  const mem = new SeatMemory(1), packed = packMatrix(row, 1, 6144), m = placeMatrix(mem, packed, 1, 6144), x = quantBatch([input], 6144), { whole } = add(t, asStored(6144));
  assert.equal(sumsJs(mem, m, x, 0, 1)[0], whole);
  for (const js of [false, true]) assert.equal(matmulQ4(mem, m, x, js)[0], whole * m.unit[0] * x.scale[0]);
});
