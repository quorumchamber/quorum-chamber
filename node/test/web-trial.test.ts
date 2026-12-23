// The site runs a seat's arithmetic in the reader's browser. It has to be the seat this package runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SeatMemory, answer, seatBytes, seatExpert, unpackMatrix, matrixBytes } from '../src/glm/q4.ts';
import { Q4_DOT_WASM, Q4_WASM } from '../src/glm/q4.wasm.ts';
import { quantBatch } from '../src/real/arena.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { HIDDEN, INTER, RIGHT, SEAT_BYTES, TrialSeat, madeUpInput, madeUpSeat, print, runnable } = await site('trial.ts');
const blob: Uint8Array = madeUpSeat(), input: Float32Array = madeUpInput();

test('the site carries the kernels this package was built with', async () => {
  const web = await site('q4.wasm.ts');
  assert.equal(web.Q4_WASM, Q4_WASM);
  assert.equal(web.Q4_DOT_WASM, Q4_DOT_WASM);
});

test('the made-up seat is a full-size one', () => {
  assert.equal(SEAT_BYTES, seatBytes());
  assert.equal(blob.length, seatBytes());
  const w = unpackMatrix(blob.subarray(0, matrixBytes(INTER, HIDDEN)), INTER, HIDDEN), top = w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(top > 0.01 && top < 0.1, `weights the size real ones are: ${top}`);
});

test('every kernel a browser may run gives the bytes the node gives, and the print the page compares with', async () => {
  const mem = new SeatMemory(1), x = quantBatch([input], HIDDEN), e = seatExpert(mem, blob);
  const right = Buffer.from(answer(mem, e, x, true).buffer);
  assert.deepEqual(Buffer.from(answer(mem, e, x).buffer), right, 'the node agrees with itself');
  assert.equal(runnable().length, 3);
  for (const k of runnable()) {
    const t = new TrialSeat(k), a: Float32Array = t.answer(t.hold(blob), input);
    assert.deepEqual(Buffer.from(a.buffer), right, k);
    assert.equal(await print(a), RIGHT, k);
  }
  assert.equal(createHash('sha256').update(right).digest('hex').slice(0, 12), RIGHT);
});
