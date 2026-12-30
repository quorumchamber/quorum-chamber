// The site can run a seat on a graphics card. A shader has 32-bit integers and fractions only, so what it does with them is
// done here in the same widths, step for step, and held against the kernel this package runs. devtools/gpu.ts asks a real card.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SeatMemory, sumsJs, type Q4Matrix } from '../src/glm/q4.ts';
import { ACT_MAX, type QBatch } from '../src/real/arena.ts';

const { LANES, sideBySide, whole } = await import(new URL('../../web/src/lib/gpu.ts', import.meta.url).href);
const BLOCK = 64;

/** The shader's steps for one row and one call, with every number kept to the width the shader has. */
function row(mem: SeatMemory, m: Q4Matrix, xs: Float32Array, r: number, k: number): [number, number] {
  const blocks = m.cols / BLOCK, w = mem.u8(m.w, (m.rows * m.cols) / 2), s = mem.u8(m.s, (m.rows * m.cols * 2) / BLOCK);
  let low = 0, rough = 0;
  for (let b = 0; b < blocks; b++) {
    let sum = -xs[(m.cols + b) * LANES + k];
    for (let c = 0; c < BLOCK; c++) {
      const byte = w[(r * m.cols + b * BLOCK) / 2 + (c >> 5) * 16 + (c & 15)] ^ 0x88, next = sum + (c & 16 ? byte >> 4 : byte & 15) * xs[(b * BLOCK + c) * LANES + k];
      assert.ok(Math.abs(next) < 2 ** 24, 'an f32 holds every whole number up to here');
      assert.equal(Math.fround(next), next);
      sum = next;
    }
    const i = (r * blocks + b) * 2, scale = s[i] | (s[i + 1] << 8), rounded = (sum >> 5) * (scale >> 1);
    assert.equal(rounded, rounded | 0, 'fits an i32');
    low = (low + Math.imul(sum, scale)) >>> 0;
    rough += rounded >> 7;
    assert.equal(rough, rough | 0, 'fits an i32');
  }
  return [low, rough];
}

for (const [rows, cols] of [[4, 6144], [4, 2048]]) test(`a shader's 32 bits give the exact total of ${cols} products`, () => {
  const nw = (rows * cols) / 2, ns = (rows * cols * 2) / BLOCK, mem = new SeatMemory(4, { hidden: cols, inter: rows }, 'plain'), w = mem.alloc(nw), s = mem.alloc(ns);
  // Two rows as large as weights and scales get, one with the lowest value four bits can hold, and one mixed.
  mem.u8(w, nw).set(Uint8Array.from({ length: nw }, (_, i) => [0x77, 0x99, 0x88, (i * 2477) & 255][Math.floor((i * 2) / cols)]));
  mem.u8(s, ns).set(Uint8Array.from({ length: ns }, (_, i) => (i < (ns * 3) / 4 ? 255 : (i * 197) & 255)));
  const q = Int16Array.from({ length: 3 * cols }, (_, i) => (i < cols ? ACT_MAX : i < 2 * cols ? -ACT_MAX : ((i * 2477) % (2 * ACT_MAX + 1)) - ACT_MAX));
  const m: Q4Matrix = { w, s, unit: new Float32Array(rows), rows, cols }, x: QBatch = { q, scale: new Float64Array(3), t: 3, n: cols }, want = sumsJs(mem, m, x, 0, 3);
  const xs = sideBySide([0, 1, 2].map((k) => ({ q: q.subarray(k * cols, (k + 1) * cols), scale: 1 })), 0, cols);
  for (let k = 0; k < 3; k++) for (let r = 0; r < rows; r++) assert.equal(whole(...row(mem, m, xs, r, k)), want[k * rows + r], `row ${r}, call ${k}`);
  assert.ok(want.some((v) => Math.abs(v) > 2 ** 40), 'big enough to need both numbers');
});

test('a call that isn’t there is answered with nothing', () => {
  const xs = sideBySide([{ q: new Int16Array(128).fill(3), scale: 1 }], 0, 128);
  assert.equal(xs.length, (128 + 2) * LANES);
  assert.deepEqual([...xs.subarray(0, LANES)], [3, ...Array(LANES - 1).fill(0)]);
  assert.deepEqual([...xs.subarray(128 * LANES, 128 * LANES + LANES)], [8 * 64 * 3, ...Array(LANES - 1).fill(0)]);
});
