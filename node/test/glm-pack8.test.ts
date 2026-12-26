// A byte a weight for the floor's own matrices (src/glm/pack8.ts): what is kept, that every kernel adds it up alike, and that the model says the same.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, HEAD_STEP, embed, nextToken, reading, type FloorShape } from '../src/glm/floor.ts';
import { bytesJs, keptBytes, packBytes, packKept, unpackBytes, type Kept } from '../src/glm/pack8.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { matrixBytes, packPasses, unpackMatrix } from '../src/glm/q4.ts';
import { relative } from '../src/glm/trial.ts';
import { addsBytes, buildNative, loadNative, sumsNative } from '../src/native.ts';
import { ACT_MAX, quantBatch } from '../src/real/arena.ts';
import { serveFiles } from './published.ts';

const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url));
const s = (JSON.parse(at('expected.json').toString()) as { shape: FloorShape }).shape, tokens = (JSON.parse(at('expected.json').toString()) as { tokens: number[] }).tokens;
const dir = mkdtempSync(join(tmpdir(), 'bytes-'));
/** Every way through native.c this chip has. */
const built = (process.arch === 'x64' ? [[], ['-mno-avx512f']] : [[]]).map((more) => buildNative(dir, () => {}, more));
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint, seed = 5;
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
});
after(() => { site.close(); rmSync(dir, { recursive: true, force: true }); });
const draw = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
/** Weights that fall off the way a model's do. */
const weights = (n: number) => Float32Array.from({ length: n }, () => (draw(2001) + draw(2001) + draw(2001) + draw(2001) - 4000) / 2e5);
const inputs = (t: number, cols: number) => quantBatch(Array.from({ length: t }, () => Float64Array.from({ length: cols }, () => (draw(2001) - 1000) / 700)), cols);

test('a byte a weight says as much as four bits twice, in no more memory', () => {
  const rows = 16, cols = 640, w = weights(rows * cols), bytes = packBytes(w, rows, cols), twice = packPasses(w, rows, cols, 2), one = matrixBytes(rows, cols);
  assert.equal(bytes.length, keptBytes(rows, cols, 'bytes'));
  assert.ok(bytes.length < twice.length);
  const a = unpackMatrix(twice.subarray(0, one), rows, cols), b = unpackMatrix(twice.subarray(one), rows, cols);
  const off = relative(w, unpackBytes(bytes, rows, cols)), was = relative(w, a.map((v, i) => v + b[i]));
  assert.ok(off < 0.007 && off < was * 1.1, `off by ${off}, four bits twice by ${was}`);
  assert.ok(floorBytes(undefined, 'bytes') < floorBytes(undefined, 2) && floorBytes(undefined, 'bytes') > floorBytes(undefined, 1) * 1.8);
  assert.throws(() => packBytes(Float32Array.from({ length: 64 }, (_, i) => (i === 9 ? NaN : 1)), 1, 64), /not a number/);
  assert.deepEqual([...unpackBytes(packBytes(new Float32Array(128), 2, 64), 2, 64)], Array(128).fill(0));
});

test('the compiled kernels add up the same integers as plain JavaScript, as large as they get and in part scales', (t) => {
  if (!built[0]) return t.skip('no compiler here');
  for (const file of built) {
    const k = loadNative(file!);
    assert.ok(addsBytes(k), k.name);
    for (const cols of [64, 192, 256, 320, 1024, 4160]) for (const t of [1, 2, 3, 4, 5, 7, 8]) {
      const rows = 1 + draw(35), hard = draw(3) === 0, n = Math.ceil(cols / 256);
      const w = new Uint8Array(Int8Array.from({ length: rows * cols }, () => (hard ? (draw(2) ? 127 : -127) : draw(255) - 127)).buffer), sc = Uint8Array.from({ length: rows * n * 2 }, () => (hard ? 255 : draw(256)));
      const q = Int16Array.from({ length: t * cols }, () => (hard ? (draw(2) ? ACT_MAX : -ACT_MAX) : draw(2 * ACT_MAX + 1) - ACT_MAX));
      assert.deepEqual(sumsNative(k, { rows, cols, t, w, s: sc, q }, 'bytes'), bytesJs(w, sc, rows, cols, q, t), `${k.name}: ${rows}x${cols}, ${t} at once`);
    }
  }
});

test('threads pack it into the bytes one would and multiply by it alike, with the kernel and without', async () => {
  const rows = 77, cols = 320, w = weights(rows * cols), whole = packBytes(w, rows, cols), x = inputs(5, cols), said: Float64Array[] = [];
  for (const file of [null, ...built]) for (const n of [1, 3]) {
    const on = await FloorThreads.open(n, cols, 0, file);
    try {
      assert.equal(on.bytes, !!file);
      assert.deepEqual(on.pack(w, rows, cols, 'bytes'), whole);
      const four = on.place([packPasses(w, rows, cols, 1)], rows, cols), times = on.place([whole], rows, cols, true), first = times(x);
      four(x);
      assert.deepEqual(times(x), first);
      said.push(first);
    } finally { await on.close(); }
  }
  for (const got of said.slice(1)) assert.deepEqual(got, said[0]);
  const w8 = unpackBytes(whole, rows, cols), want = Float64Array.from({ length: rows }, (_, r) => { let a = 0; for (let c = 0; c < cols; c++) a += w8[r * cols + c] * x.q[c] * x.scale[0]; return a; });
  assert.ok(relative(want, said[0].subarray(0, rows)) < 1e-6);
});

test('the model says the same with its floor kept so, closer than packed once, and the same bits in C and out of it', async (t) => {
  /** The last hidden states and what comes next, reading all tokens at once; experts are left out. */
  const run = async (passes: Kept, file: string | null) => {
    const on = await FloorThreads.open(2, widest(s), 0, file);
    try {
      const mats = packed(from, { shape: s, passes, threads: on });
      let xs = await embed(from, tokens, s);
      for (let l = 0; l < s.layers; l++) { const layer = await FloorLayer.read(from, l, s, mats); xs = layer.attend(xs, reading(s, tokens.length, l)); }
      return (await nextToken(from, xs, s, HEAD_STEP, mats)).map((row) => Float64Array.from(row));
    } finally { await on.close(); }
  };
  const plain = await run('bytes', null), once = await run(1, null), twice = await run(2, null), off = (a: Float64Array[], b: Float64Array[]) => a.reduce((n, row, i) => n + relative(row, b[i]), 0) / a.length;
  const byte = off(twice, plain), four = off(twice, once);
  t.diagnostic(`a byte a weight is ${byte.toFixed(4)} from four bits twice, four bits once ${four.toFixed(4)}`);
  assert.ok(byte < four / 6);
  for (const file of built) if (file) assert.deepEqual(await run('bytes', file), plain);
});

test('any matrix may be kept in any way', () => { for (const kept of [1, 2, 'bytes'] as const) assert.equal(packKept(weights(3 * 128), 3, 128, kept).length, keptBytes(3, 128, kept)); });
