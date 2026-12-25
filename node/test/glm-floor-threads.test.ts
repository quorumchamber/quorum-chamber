import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { SeatMemory, matmulQ4, matrixBytes, packMatrix, packPasses, placeMatrix } from '../src/glm/q4.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { quantBatch } from '../src/real/arena.ts';
import { Past } from '../src/real/past.ts';

const WIDE = 256, open: FloorThreads[] = [], crew = async (n: number) => { const t = n === 1 ? FloorThreads.alone(WIDE) : await FloorThreads.open(n, WIDE); open.push(t); return t; };
after(async () => { await Promise.all(open.map((t) => t.close())); });
const weights = (rows: number, cols: number, seed: number) => Float32Array.from(randomInputs(1, rows * cols, seed)[0]), vector = (n: number, seed: number) => quantBatch(randomInputs(1, n, seed), n);
const split = (blob: Uint8Array, one: number) => Array.from({ length: blob.length / one }, (_, p) => blob.subarray(p * one, (p + 1) * one));

test('any number of threads gives the same bits as one, for every matrix and in any order', async () => {
  const shapes = [[256, 64], [2, 128], [77, 192], [1, 64], [200, 256]], blobs = shapes.map(([r, c], i) => split(packPasses(weights(r, c, i + 1), r, c, i % 2 ? 2 : 1), matrixBytes(r, c)));
  const want = (i: number, seed: number) => {
    const [r, c] = shapes[i], mem = new SeatMemory(1, { hidden: WIDE, inter: WIDE }), out = new Float64Array(r);
    for (const b of blobs[i]) matmulQ4(mem, placeMatrix(mem, b, r, c), vector(c, seed)).forEach((v, k) => { out[k] += v; });
    return out;
  };
  for (const n of [1, 2, 3, 7]) {
    const t = await crew(n), times = shapes.map(([r, c], i) => t.place(blobs[i], r, c));
    for (let go = 0; go < 60; go++) { const i = (go * 7) % shapes.length; assert.deepEqual(times[i](vector(shapes[i][1], go)), want(i, go), `${n} threads, matrix ${i}`); }
  }
});

test('several vectors at once are each multiplied as if alone, and more blocks of memory change nothing', async () => {
  const rows = 200, cols = 256, w = weights(rows, cols, 5), blobs = split(packPasses(w, rows, cols, 2), matrixBytes(rows, cols));
  for (const n of [1, 3]) {
    const t = await crew(n), big = [t.room(20 * 2 ** 20), t.room(20 * 2 ** 20)], times = t.place(blobs, rows, cols);
    assert.notEqual(big[0].place.block, big[1].place.block);
    for (const many of [2, 5, 8]) {
      const xs = randomInputs(many, cols, many), all = times(quantBatch(xs, cols));
      xs.forEach((x, k) => assert.deepEqual(all.slice(k * rows, (k + 1) * rows), times(quantBatch([x], cols)), `${n} threads, vector ${k} of ${many}`));
    }
    assert.throws(() => times(quantBatch(randomInputs(9, cols, 1), cols)), /1 to 8 vectors/);
  }
});

test('threads pack a matrix into the bytes one would', async () => {
  for (const n of [1, 2, 7]) for (const [r, c] of [[77, 192], [3, 64], [1, 128]]) for (const passes of [1, 2] as const) {
    const w = weights(r, c, r + passes), t = open.find((o) => o.size === n) ?? await crew(n);
    assert.deepEqual(t.pack(w, r, c, passes), packPasses(w, r, c, passes), `${n} threads, ${r}x${c}, ${passes} passes`);
  }
});

test('an answer is not changed by the next one', async () => {
  const t = await crew(2), times = t.place([packMatrix(weights(8, 64, 3), 8, 64)], 8, 64), a = times(vector(64, 1)), kept = a.slice();
  times(vector(64, 2));
  assert.deepEqual(a, kept);
});

test('what does not fit is refused', async () => {
  const t = await crew(2), times = t.place([packMatrix(weights(8, 64, 3), 8, 64)], 8, 64);
  assert.throws(() => times(vector(128, 1)), /1 to 8 vectors of 64/);
  assert.throws(() => t.place([], WIDE + 1, 64), /wider than/);
  assert.throws(() => t.place([], 8, WIDE + 64), /wider than/);
});

test('a conversation split over threads by heads is the one a single thread keeps, bit for bit', async () => {
  const shape = { layers: 1, heads: 5, headDim: 24, valueDim: 32, maxCtx: 40 }, inv = 1 / Math.sqrt(24), noise = (n: number, seed: number) => Float64Array.from(randomInputs(1, n, seed)[0]);
  const word = (i: number) => [noise(5 * 24, 3 * i + 1), noise(5 * 32, 3 * i + 2), noise(5 * 24, 3 * i + 3)] as const;
  for (const n of [1, 2, 3, 7]) {
    const t = await crew(n), one = new Past(shape), a = t.past(shape), other = t.past(shape);
    for (let i = 0; i < 30; i++) {
      const [k, v, q] = word(i), [k2, v2, q2] = word(i + 500);
      assert.deepEqual(a.look(i, k, v, q, i + 1, inv), one.look(i, k, v, q, i + 1, inv), `${n} threads, word ${i}`);
      other.look(i, k2, v2, q2, i + 1, inv);
    }
    // Going back is only counting from an earlier word, and a copy goes on from where the first one was.
    const b = t.past({ ...shape, maxCtx: 20 });
    b.copy(a, 11);
    const [k, v, q] = word(99), want = one.look(11, k, v, q, 12, inv);
    assert.deepEqual(b.look(11, k, v, q, 12, inv), want);
    a.close();
    assert.deepEqual(b.look(11, k, v, q, 12, inv), want);
    assert.throws(() => b.look(20, k, v, q, 21, inv), /room for 20 words/);
    assert.throws(() => b.copy(other, 21), /room for 20 words/);
    assert.throws(() => b.copy(one, 3), /kept by other threads/);
    other.close(); b.close();
  }
});

test('heads wider than the threads were opened for are refused', async () => {
  const t = await crew(2);
  assert.throws(() => t.past({ layers: 1, heads: 5, headDim: 64, maxCtx: 8 }), /wider than/);
});
