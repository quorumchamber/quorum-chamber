// Looking back over the notes heads share finds what unpacked keys and values would.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Notes, type NotesShape } from '../src/glm/notes.ts';
import { exp } from '../src/model/exp.ts';
import { randomInputs } from '../src/glm/trial.ts';

const shape: NotesShape = { heads: 3, latent: 24, rope: 8, maxCtx: 50 }, n = shape.latent + shape.rope, inv = 1 / Math.sqrt(20), f = Math.fround;
const noise = (many: number, seed: number) => Float64Array.from(randomInputs(1, many, seed)[0]);
const latent = Array.from({ length: 50 }, (_, i) => noise(shape.latent, i + 1)), place = Array.from({ length: 50 }, (_, i) => noise(shape.rope, i + 101)), ask = (seed: number) => Float32Array.from(noise(shape.heads * n, seed + 500));
const filled = (words: number, c = shape, off = 0) => { const k = new Notes(c); for (let i = 0; i < words; i++) k.put(i, latent[(i + off) % 50], place[(i + off) % 50]); return k; };
const word = (i: number, d: number) => (d < shape.latent ? latent[i][d] : place[i][d - shape.latent]);

/** The same in plain loops: every product and every sum rounded to float32, a sum of its own for each of eight words. */
function plainly(asked: Float32Array, count: number) {
  const all = new Float64Array(shape.heads * shape.latent);
  for (let h = 0; h < shape.heads; h++) {
    const s = Array.from({ length: count }, (_, i) => { let a = 0; for (let d = 0; d < n; d++) a = f(a + f(asked[h * n + d] * f(word(i, d)))); return a * inv; }), max = Math.max(...s), e = s.map((v) => exp(v - max)), sum = e.reduce((a, b) => a + b, 0);
    for (let d = 0; d < shape.latent; d++) { const eight = new Float32Array(8); e.forEach((v, i) => { eight[i % 8] = f(eight[i % 8] + f(f(v / sum) * f(latent[i][d]))); }); all[h * shape.latent + d] = eight.reduce((a, b) => a + b, 0); }
  }
  return all;
}
/** In float64, over the words given. */
const exactly = (asked: Float32Array, words: { latent: Float64Array; place: Float64Array }[]) => Array.from({ length: shape.heads }, (_, h) => {
  const s = words.map((w) => [...w.latent, ...w.place].reduce((a, v, d) => a + v * asked[h * n + d], 0) * inv), max = Math.max(...s), e = s.map((v) => Math.exp(v - max)), sum = e.reduce((a, b) => a + b, 0);
  return Array.from({ length: shape.latent }, (_, d) => words.reduce((a, w, i) => a + (e[i] / sum) * w.latent[d], 0));
}).flat();
const near = (got: Float64Array, exp: number[]) => { assert.equal(got.length, exp.length); exp.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 1e-5, `${i}: ${got[i]} is not ${v}`)); };

test('a look back is the plain loops, bit for bit, for one word, a block, and every number between', () => {
  const k = filled(50);
  for (const count of [1, 2, 7, 8, 9, 16, 31, 50]) { assert.deepEqual(k.look(ask(count), count, inv), plainly(ask(count), count), `${count} words`); near(k.look(ask(count), count, inv), exactly(ask(count), latent.slice(0, count).map((l, i) => ({ latent: l, place: place[i] })))); }
});

test('a second lap finds the first one\'s words and the last few of its own, weighed together', () => {
  const first = filled(50), own = filled(50, shape, 17), at = (i: number) => ({ latent: latent[i % 50], place: place[i % 50] });
  for (const [count, from] of [[1, 0], [9, 0], [30, 20], [30, 24], [50, 45]]) near(own.look(ask(count), count, inv, { first, from }), exactly(ask(count), [...Array.from({ length: count }, (_, i) => at(i)), ...Array.from({ length: count - from }, (_, i) => at(from + i + 17))]));
});

test('a copy goes on from where the other was, with room of its own', () => {
  const from = filled(30), more = new Notes({ ...shape, maxCtx: 90 }), less = new Notes({ ...shape, maxCtx: 13 });
  more.copy(from, 30); less.copy(from, 13);
  assert.deepEqual(more.look(ask(1), 30, inv), from.look(ask(1), 30, inv));
  assert.deepEqual(less.look(ask(1), 13, inv), from.look(ask(1), 13, inv));
  from.put(4, latent[40], place[40]);
  assert.notDeepEqual(more.look(ask(1), 30, inv), from.look(ask(1), 30, inv));
  assert.throws(() => less.copy(from, 14), /room for 13 words/);
  assert.throws(() => less.put(13, latent[0], place[0]), /room for 13 words/);
});

test('a word taken back is written over', () => {
  const k = filled(20), right = filled(12);
  k.put(12, latent[30], place[30]); right.put(12, latent[30], place[30]);
  assert.deepEqual(k.look(ask(3), 13, inv), right.look(ask(3), 13, inv));
});
