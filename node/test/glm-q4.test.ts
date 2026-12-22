import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quantBatch, type QBatch } from '../src/real/arena.ts';
import { leafHash } from '../src/model/merkle.ts';
import { BLOCK, KERNELS, SeatMemory, answer, hardest, kernel, matmulQ4, matrixBytes, packExpert, packMatrix, placeMatrix, seatBytes, seatExpert, sumsJs } from '../src/glm/q4.ts';

const rng = (seed: number) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9) | 0) >>> 0) / 2 ** 32;
const values = (n: number, seed: number, scale = 0.02) => { const r = rng(seed); return Float32Array.from({ length: n }, () => (r() + r() + r() - 1.5) * scale); };
const SMALL = { hidden: 256, inter: 128 };
const small = (seed = 1) => {
  const n = SMALL.hidden * SMALL.inter;
  return packExpert(values(n, seed), values(n, seed + 1), values(n, seed + 2), SMALL);
};
const batch = (t: number, n: number, seed: number) => quantBatch(Array.from({ length: t }, (_, k) => values(n, seed + k, 3)), n);

test('a GLM-5.2 seat is 20.09 MB and all of them are 385.8 GB', () => {
  assert.equal(seatBytes(), 20_094_976);
  assert.equal(Math.round((seatBytes() * 19_200) / 1e8), 3858);
});

test('the kernel and plain JavaScript give the same bytes', () => {
  const mem = new SeatMemory(8, SMALL), e = seatExpert(mem, small());
  const x = batch(11, SMALL.hidden, 40);
  assert.deepEqual(Buffer.from(answer(mem, e, x).buffer), Buffer.from(answer(mem, e, x, true).buffer));
});

test('a token gets the same answer alone as in a batch', () => {
  const mem = new SeatMemory(8, SMALL), e = seatExpert(mem, small());
  const x = batch(5, SMALL.hidden, 90), all = answer(mem, e, x), n = SMALL.hidden;
  for (let k = 0; k < 5; k++) {
    const one: QBatch = { q: x.q.slice(k * n, (k + 1) * n), scale: x.scale.slice(k, k + 1), t: 1, n };
    assert.deepEqual(answer(mem, e, one), all.slice(k * n, (k + 1) * n));
  }
});

test('the largest sum a full GLM-5.2 row can make is still exact', () => {
  const cols = 6144, shape = { hidden: cols, inter: 64 };
  const mem = new SeatMemory(2, shape);
  const blob = packMatrix(new Float32Array(cols).fill(1), 1, cols);
  const w = mem.alloc(cols / 2), s = mem.alloc((cols * 2) / BLOCK);
  mem.u8(w, cols / 2).set(blob.subarray(0, cols / 2));
  mem.u8(s, (cols * 2) / BLOCK).fill(255);
  const m = { w, s, unit: new Float32Array([1]), rows: 1, cols };
  const x: QBatch = { q: new Int16Array(cols * 2).fill(2047, 0, cols).fill(-2047, cols), scale: new Float64Array([1, 1]), t: 2, n: cols };
  const most = cols * 7 * 2047 * 65535;
  assert.ok(most < Number.MAX_SAFE_INTEGER);
  assert.deepEqual([...mem.sums(m, x, 0, 2)], [most, -most]);
  assert.deepEqual([...sumsJs(mem, m, x, 0, 2)], [most, -most]);
});

test('four bits keep a matrix close to the original', () => {
  const src = values(64 * 256, 7), mem = new SeatMemory(1, { hidden: 256, inter: 64 });
  const blob = packMatrix(src, 64, 256), w = mem.alloc((64 * 256) / 2), s = mem.alloc(64 * 4 * 2);
  mem.u8(w, 8192).set(blob.subarray(0, 8192));
  mem.u8(s, 512).set(blob.subarray(8192, 8704));
  const m = { w, s, unit: new Float32Array(blob.slice(8704).buffer), rows: 64, cols: 256 };
  const xs = values(256, 9, 1), y = matmulQ4(mem, m, quantBatch([xs], 256));
  let err = 0, ref = 0;
  for (let r = 0; r < 64; r++) { let v = 0; for (let c = 0; c < 256; c++) v += src[r * 256 + c] * xs[c]; err += (y[r] - v) ** 2; ref += v * v; }
  assert.ok(Math.sqrt(err / ref) < 0.12, `relative error ${Math.sqrt(err / ref)}`);
});

test('a packed seat answers like the weights it was made from, whether its bytes arrive as a Buffer or an array', () => {
  const { hidden, inter } = SMALL, n = hidden * inter, [g, u, d] = [1, 2, 3].map((s) => values(n, s));
  const times = (w: Float32Array, rows: number, cols: number, x: ArrayLike<number>) => Float64Array.from({ length: rows }, (_, r) => { let s = 0; for (let c = 0; c < cols; c++) s += w[r * cols + c] * x[c]; return s; });
  const x = values(hidden, 70, 3), a = times(g, inter, hidden, x), b = times(u, inter, hidden, x);
  const full = times(d, hidden, inter, a.map((v, i) => (v / (1 + Math.exp(-v))) * b[i]));
  const off = (blob: Uint8Array) => { const mem = new SeatMemory(1, SMALL), y = answer(mem, seatExpert(mem, blob), quantBatch([x], hidden)); let e = 0, f = 0; full.forEach((v, i) => { e += (v - y[i]) ** 2; f += v * v; }); return Math.sqrt(e / f); };
  const fitted = packExpert(g, u, d, SMALL), plain = packExpert(g, u, d, SMALL, false);
  assert.equal(off(fitted), off(Uint8Array.from(fitted)));
  assert.ok(off(fitted) < 0.2, `relative error ${off(fitted)}`);
  assert.ok(off(fitted) < off(plain), `fitted ${off(fitted)}, plain ${off(plain)}`);
});

test('zero rows stay zero, the same input packs to the same bytes, and a changed byte changes the hash', () => {
  const z = packMatrix(new Float32Array(2 * 64), 2, 64);
  assert.ok(z.every((b) => b === 0));
  assert.equal(z.length, matrixBytes(2, 64));
  const a = small(5), b = small(5);
  assert.deepEqual(leafHash(0, a), leafHash(0, b));
  b[100] ^= 1;
  assert.notDeepEqual(leafHash(0, a), leafHash(0, b));
});

test('bad input is refused, not guessed at', () => {
  const mem = new SeatMemory(1, SMALL);
  assert.throws(() => packMatrix(new Float32Array(100), 2, 50), /multiple of 64/);
  assert.throws(() => packMatrix(new Float32Array(64).fill(NaN), 1, 64), /not a number/);
  assert.throws(() => seatExpert(mem, new Uint8Array(10)), /a seat is/);
  const e = seatExpert(mem, small());
  assert.throws(() => answer(mem, e, batch(1, 64, 1)), /matrix wants/);
});

test('packing does not change by a single byte', () => {
  // Every holder of a seat has to end up with the same bytes, so these prints are fixed: a packer that moves them makes new
  // seats. The weights are cut to 16-bit floats like the published ones, where values halfway between two steps are common.
  const w = new Uint32Array(values(BLOCK * 4 * 256, 7).buffer).map((v) => v & 0xffff0000), src = new Float32Array(w.buffer);
  assert.equal(leafHash(0, packMatrix(src, 256, BLOCK * 4)).toString('hex').slice(0, 16), '791eb30f581a533d');
});

test('every kernel gives the integers plain JavaScript gives, on odd shapes and on the largest numbers', () => {
  const right = hardest('plain');
  assert.notEqual(kernel(), 'plain', 'Node 22 has the dot-product instruction on every chip');
  for (const k of KERNELS) {
    assert.deepEqual(hardest(k), right, `${k} on the hardest inputs`);
    for (const [rows, cols, t] of [[1, 64, 1], [2, 128, 3], [7, 192, 2], [64, 256, 5]]) {
      const mem = new SeatMemory(5, { hidden: cols, inter: rows }, k), m = placeMatrix(mem, packMatrix(values(rows * cols, rows + cols), rows, cols), rows, cols);
      const x = quantBatch(Array.from({ length: t }, (_, i) => values(cols, 90 + i)), cols);
      const want = sumsJs(mem, m, x, 0, t);
      assert.deepEqual(mem.sums(m, x, 0, t).slice(), want, `${k} on ${rows}x${cols}, ${t} at once`);
    }
  }
});

test('the largest block sum is really reached, so the hardest inputs are the hardest', () => {
  assert.equal(hardest('plain')[0], 2 * 64 * 7 * 2047 * 65535);
});
