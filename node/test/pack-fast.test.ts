// pack4.wat has to give the bytes of the plain code for any float32 there is: seats' fingerprints are published, and one odd
// rounding would make a machine's seat somebody else's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packMatrix } from '../src/glm/pack4.ts';

const BLOCK = 64;
function numbers(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}
const bell = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const same = (w: Float32Array, rows: number, cols: number, what: string) => assert.ok(Buffer.from(packMatrix(w, rows, cols)).equals(Buffer.from(packMatrix(w, rows, cols, true, true))), what);

test('weights like a model\'s, at every size a float32 has', () => {
  const rows = 6, cols = 4 * BLOCK;
  for (let e = -149; e <= 124; e += 3) {
    const r = numbers(1000 + e);
    same(Float32Array.from({ length: rows * cols }, () => bell(r) * 2 ** e), rows, cols, `2^${e}`);
  }
});

test('any bit pattern that is a number, sizes mixed inside a block', () => {
  const rows = 40, cols = 2 * BLOCK, r = numbers(7), bits = new Uint32Array(rows * cols), w = new Float32Array(bits.buffer);
  for (let turn = 0; turn < 30; turn++) {
    for (let i = 0; i < bits.length; i++) do bits[i] = Math.floor(r() * 2 ** 32); while (!Number.isFinite(w[i]));
    same(w, rows, cols, `turn ${turn}`);
    for (let i = 0; i < w.length; i++) w[i] = Math.fround((r() - 0.5) * 2 ** -Math.floor(r() * 30));
    same(w, rows, cols, `close sizes, turn ${turn}`);
  }
});

test('weights cut to 16 bits, as the published files hold them', () => {
  const rows = 64, cols = 8 * BLOCK, r = numbers(16), w = Float32Array.from({ length: rows * cols }, () => bell(r) * 0.01);
  const bits = new Uint32Array(w.buffer);
  for (let i = 0; i < bits.length; i++) bits[i] &= 0xffff0000;
  same(w, rows, cols, 'bf16');
});

test('halves, plateaus and blocks of zeros', () => {
  const cols = 3 * BLOCK;
  for (let top = 1; top <= 24; top++) {
    const w = new Float32Array(4 * cols);
    for (let c = 0; c < BLOCK; c++) {
      w[c] = ((c % (2 * top + 1)) - top) / 2;              // lands on halves for a scale of one
      w[2 * BLOCK + c] = c === 5 ? -top : 0;               // one weight alone, after a block of zeros
      w[cols + c] = c % 2 ? top : -top;                    // every weight the largest
      w[cols + BLOCK + c] = c ? 2 ** -40 : top;            // the rest far below the grid
      w[3 * cols + c] = -0;                                // and a row with nothing in it but a negative zero, after a row of zeros
    }
    same(w, 4, cols, `top ${top}`);
  }
});

test('a wide matrix, one block, and more blocks than the page has room for', () => {
  const r = numbers(3);
  for (const blocks of [1, 2, 127, 128, 129]) same(Float32Array.from({ length: 3 * blocks * BLOCK }, () => bell(r)), 3, blocks * BLOCK, `${blocks} blocks`);
});

test('what is not a number is refused in the same words', () => {
  for (const bad of [NaN, Infinity, -Infinity]) for (const at of [0, 63, 64, 200]) {
    const w = new Float32Array(2 * 2 * BLOCK).fill(0.5); w[at] = bad;
    const say = (plain: boolean) => { try { packMatrix(w, 2, 2 * BLOCK, true, plain); return ''; } catch (e) { return (e as Error).message; } };
    assert.match(say(false), /has a weight that is not a number/);
    assert.equal(say(false), say(true), `${bad} at ${at}`);
  }
});
