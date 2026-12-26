// Attention's kernel against the plain loops it replaced: not close, the same bits.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exp } from '../src/model/exp.ts';
import { buildNative, loadNative } from '../src/native.ts';
import { Arena } from '../src/real/arena.ts';
import { Past, pastOn, Rows } from '../src/real/past.ts';

const dir = mkdtempSync(join(tmpdir(), 'past-')), files = (process.arch === 'x64' ? [[], ['-mno-avx512f']] : [[]]).map((more) => buildNative(dir, () => {}, more));
/** WebAssembly, and whatever compiles for this chip (src/native.c). */
const kernels = [null, ...files.flatMap((f) => (f ? [loadNative(f)] : []))];
after(() => { pastOn(null); rmSync(dir, { recursive: true, force: true }); });

const c = { layers: 2, heads: 3, headDim: 11, valueDim: 6, maxCtx: 41 }, hk = c.heads * c.headDim, hv = c.heads * c.valueDim;
let h = 7;
const rand = () => (((h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296) * 2 - 1) * 10 ** ((h % 7) - 3);
const vec = (n: number) => Float64Array.from({ length: n }, rand);
const bits = (x: Float64Array) => Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('hex');

/** The loops as they were: every sum and every softmax first to last. */
function plain(keys: Float32Array[], values: Float32Array[], query: Float64Array, count: number, inv: number) {
  const out = new Float64Array(hv);
  for (let head = 0; head < c.heads; head++) {
    const o = head * c.headDim, score: number[] = [];
    for (let j = 0; j < count; j++) {
      let acc = 0;
      for (let d = 0; d < c.headDim; d++) acc += query[o + d] * keys[j][o + d];
      score.push(acc * inv);
    }
    const max = Math.max(...score), e = score.map((s) => exp(s - max)), sum = e.reduce((a, b) => a + b, 0);
    for (let j = 0; j < count; j++) for (let d = head * c.valueDim; d < (head + 1) * c.valueDim; d++) out[d] += (e[j] / sum) * values[j][d];
  }
  return out;
}

for (const kernel of kernels) {
const on = kernel?.name ?? 'wasm';
test(`${on}: attention gives the bits of the plain loops at every length, also after a copy and after going back`, () => {
  pastOn(kernel);
  let past = new Past(c);
  const inv = 1 / Math.sqrt(c.headDim), keys: Float32Array[][] = [[], []], values: Float32Array[][] = [[], []];
  const read = (pos: number) => {
    for (let l = 0; l < c.layers; l++) {
      const k = vec(hk), v = vec(hv);
      keys[l][pos] = Float32Array.from(k);
      values[l][pos] = Float32Array.from(v);
      past.put(l, pos, k, v);
    }
  };
  const same = (count: number) => {
    for (let l = 0; l < c.layers; l++) {
      const q = vec(hk);
      assert.equal(bits(past.attend(l, q, count, inv)), bits(plain(keys[l], values[l], q, count, inv)), `layer ${l}, ${count} words`);
    }
  };
  for (let pos = 0; pos < c.maxCtx; pos++) { read(pos); same(pos + 1); }
  const other = new Past({ ...c, maxCtx: 30 });
  other.copy(past, 21);
  past = other;
  same(21);
  for (let pos = 13; pos < 30; pos++) { read(pos); same(pos + 1); }
  assert.throws(() => past.put(0, 30, vec(hk), vec(hv)), /room for 30/);
  assert.throws(() => past.copy(other, 31), /room for 30/);
});

test(`${on}: neighbouring words looking back together get the bits each gets alone, on one thread and on three`, async () => {
  pastOn(kernel);
  const a = kernel ? new Arena({ threads: 3, native: kernel }) : null;
  // Heads that share keys, a width no vector register divides, and one conversation long enough to be worth sharing.
  for (const [s, words, big] of [[{ layers: 2, heads: 6, kvHeads: 2, headDim: 11, valueDim: 6, maxCtx: 90 }, [1, 2, 3, 4, 5, 8, 13], 1], [{ layers: 1, heads: 4, headDim: 64, maxCtx: 300 }, [64, 1, 7, 130], 1], [{ layers: 1, heads: 2, headDim: 8, maxCtx: 60 }, [9, 30], 300],
    // Farther back than one stretch of native.c's look_far.
    [{ layers: 1, heads: 2, headDim: 10, valueDim: 6, maxCtx: 900 }, [250, 5, 8, 11, 64, 1, 173, 64, 9], 1]] as const) {
    const hk = s.heads * s.headDim, kept = 'kvHeads' in s ? s.kvHeads : s.heads, wide = 'valueDim' in s ? s.valueDim : s.headDim, past = new Past(s), inv = 1 / Math.sqrt(s.headDim);
    for (let l = 0; l < s.layers; l++) for (let i = 0; i < s.maxCtx; i++) past.put(l, i, vec(kept * s.headDim), vec(kept * wide));
    let at = 1;
    for (const t of words) {
      const q = vec(t * hk).map((v) => v * big), l = t % s.layers, one = Buffer.concat(Array.from({ length: t }, (_, i) => { const r = past.attend(l, q.subarray(i * hk, (i + 1) * hk), at + i, inv); return Buffer.from(r.buffer, r.byteOffset, r.byteLength); })).toString('hex');
      assert.equal(bits(past.attendAll(l, q, at, inv)), one, `${t} words from ${at}`);
      if (a) assert.equal(bits(past.attendAll(l, q, at, inv, (kind, what, heads) => a.job!(kind, what, heads, 1e9))), one, `${t} words from ${at}, three threads`);
      at += t;
    }
    assert.throws(() => past.attendAll(0, vec(2 * hk), s.maxCtx, inv), /there is room for/);
  }
  await a?.close();
});

test(`${on}: conversations of different lengths looking back in one job get the bits each gets alone`, async () => {
  pastOn(kernel);
  const a = kernel ? new Arena({ threads: 3, native: kernel }) : null, s = { layers: 2, heads: 4, headDim: 16, maxCtx: 120 }, hk = 64, inv = 1 / 4;
  const some = [[1, 1], [97, 1], [40, 5], [8, 2], [120, 1]].map(([count, t]) => {
    const past = new Past({ ...s, maxCtx: s.maxCtx + count });
    for (let i = 0; i < count + t - 1; i++) past.put(1, i, vec(hk), vec(hk));
    return { past, queries: vec(t * hk), count };
  });
  const each = some.map((o) => bits(o.past.attendAll(1, o.queries, o.count, inv)));
  assert.deepEqual(Past.attendEach(1, some, inv).map(bits), each);
  if (a) assert.deepEqual(Past.attendEach(1, some, inv, (kind, what, pieces) => a.job!(kind, what, pieces, 1e9)).map(bits), each, 'on three threads');
  assert.throws(() => Past.attendEach(1, [some[0], { ...some[1], count: 9_999 }], inv), /there is room for/);
  await a?.close();
});

test(`${on}: rows times a vector give the bits of the plain loops, and refuse numbers float32 cannot hold`, () => {
  pastOn(kernel);
  const rows = 11, cols = 9, tables = [0, 1].map(() => vec(rows * cols).map(Math.fround)), r = new Rows(tables, rows, cols);
  for (const [t, w] of tables.entries()) {
    const x = vec(cols), want = new Float64Array(rows);
    for (let e = 0; e < rows; e++) for (let i = 0; i < cols; i++) want[e] += w[e * cols + i] * x[i];
    assert.equal(bits(r.times(t, x).slice(0, rows)), bits(want));
  }
  assert.throws(() => new Rows([Float64Array.of(0.1)], 1, 1), /float32/);
});

test(`${on}: heads that share keys and values read the bits they would with a copy each, and an uneven share is refused`, () => {
  pastOn(kernel);
  const few = new Past({ layers: 2, heads: 6, kvHeads: 2, headDim: 8, maxCtx: 20 }), each = new Past({ layers: 2, heads: 6, headDim: 8, maxCtx: 20 });
  const spread = (x: Float64Array) => Float64Array.from({ length: 48 }, (_, i) => x[(i < 24 ? 0 : 8) + (i % 8)]);
  for (let pos = 0; pos < 20; pos++) for (const l of [0, 1]) {
    const k = vec(16), v = vec(16), q = vec(48);
    few.put(l, pos, k, v); each.put(l, pos, spread(k), spread(v));
    assert.equal(bits(few.attend(l, q, pos + 1, 0.3)), bits(each.attend(l, q, pos + 1, 0.3)));
  }
  const again = new Past({ ...few.c, maxCtx: 12 }), q = vec(48);
  again.copy(few, 11);
  assert.equal(bits(again.attend(1, q, 11, 0.3)), bits(each.attend(1, q, 11, 0.3)));
  assert.throws(() => new Past({ layers: 1, heads: 6, kvHeads: 4, headDim: 8, maxCtx: 8 }), /cannot share 4 keys evenly/);
});
}

test('at the sizes the live models have, every kernel gives the bits of the first', () => {
  for (const [heads, headDim, valueDim] of [[16, 128, 128], [20, 64, 256], [4, 24, 14]]) {
    const all = kernels.map((k) => { pastOn(k); return new Past({ layers: 1, heads, headDim, valueDim, maxCtx: 150 }); });
    for (let pos = 0; pos < 150; pos++) {
      const k = vec(heads * headDim), v = vec(heads * valueDim), q = pos % 10 === 9 ? vec(heads * headDim) : null;
      all.forEach((p) => p.put(0, pos, k, v));
      if (q) assert.equal(new Set(all.map((p) => bits(p.attend(0, q, pos + 1, 0.1)))).size, 1, `${heads} heads of ${headDim} and ${valueDim}, ${pos + 1} words`);
    }
  }
});
