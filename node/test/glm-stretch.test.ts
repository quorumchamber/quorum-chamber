// A layer in a few long jobs of the compiled kernel gives the bits of the same layer in many small steps.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildNative } from '../src/native.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, goOn, reading, wanted, type FloorShape, type Source } from '../src/glm/floor.ts';
import { packed, widest } from '../src/glm/packed.ts';
import { Past } from '../src/real/past.ts';
import { MOST } from '../src/glm/stretch.ts';

const s: FloorShape = { hidden: 128, heads: 4, qRank: 64, kvRank: 64, nope: 24, rope: 8, value: 32, theta: 1e4, eps: 1e-5, wide: 192, inter: 64, experts: 11, called: 3, scale: 1.8, layers: 2, dense: 1, vocab: 700, window: 512 };
const some = (name: string, n: number, by: number) => { let h = 7; for (const c of name) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return Float32Array.from({ length: n }, () => { h = (Math.imul(h, 1664525) + 1013904223) | 0; return (h / 2 ** 31) * by; }); };
const from: Source = {
  vector: async (name, n) => some(name, n, 0.3).map((v) => (name.endsWith('bias') ? v / 9 : 1 + v)),
  rows: async (name, a, b, rows, cols) => some(name, rows * cols, 1.7 / Math.sqrt(cols)).subarray(a * cols, b * cols),
};
const words = (t: number, seed: number) => Array.from({ length: t }, (_, i) => Float64Array.from(some(`word ${seed} ${i}`, s.hidden, 1 + (i % 5))));
const bits = (xs: Float64Array[]) => { const h = createHash('sha256'); for (const x of xs) { assert.ok(x.every(Number.isFinite)); h.update(Buffer.from(x.buffer, x.byteOffset, x.byteLength)); } return h.digest('hex').slice(0, 12); };

const dir = mkdtempSync(join(tmpdir(), 'stretch-')), native = buildNative(dir);
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Ling-3.0's layers: 0 and 1 keep tables, 3 looks back at words with a gate on every head.
const ling: FloorShape = { ...s, layers: 4, eps: 1e-6, experts: 16, delta: { every: 4, head: 32, conv: 4, low: -5 }, groups: { of: 4, take: 2 } };

test('a layer that keeps tables, and one with gates on its heads, have the same bits in long jobs, also when words are taken back', { skip: !native }, async () => {
  const crews = [await FloorThreads.open(1, widest(ling)), await FloorThreads.open(1, widest(ling), 0, native), await FloorThreads.open(3, widest(ling), 0, native)];
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const mats = packed(from, { shape: ling, threads: on }), out: string[] = [];
      for (const l of [0, 1, 3]) {
        const layer = await FloorLayer.read(from, l, ling, mats), kept = reading(ling, 200, on, l), look = (t: number, seed: number) => out.push(bits(layer.attend(words(t, seed), kept)));
        for (const [k, t] of [1, 1, 3, 11, 64, 2].entries()) look(t, k);
        // A guess of seven words of which three were right, then all of one that was wrong, then none.
        for (const right of [3, 0, 6]) { const was = kept.count; look(7, 20 + right); kept.count = was + right; look(1, 30 + right); look(5, 40); }
        const more = goOn(ling, kept, 300, on, kept.count, false, l);
        out.push(bits(layer.attend(words(2, 99), more)), JSON.stringify(layer.routes(words(2, 98)).map((r) => [...(r.picks ?? [])])));
      }
      said.push(out);
    }
    assert.deepEqual(said[1], said[0]);
    assert.deepEqual(said[2], said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});

test('a layer in long jobs has the bits of one in small steps, however many threads and words', { skip: !native }, async () => {
  const crews = [await FloorThreads.open(1, widest(s)), await FloorThreads.open(1, widest(s), 0, native), await FloorThreads.open(3, widest(s), 0, native)];
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const mats = packed(from, { shape: s, threads: on }), out: string[] = [];
      for (const l of [0, 1]) {
        const layer = await FloorLayer.read(from, l, s, mats), kept = reading(s, 200, on);
        // One word, a few, more than a product takes at once, more than a stretch takes at once.
        for (const [k, t] of [1, 3, 11, MOST + 9, 1].entries()) {
          const xs = layer.attend(words(t, k), kept), told = layer.routes(xs), own = layer.share(told.map((r) => r.shown));
          assert.equal(told[0].picks?.size ?? 0, l ? s.called : 0);
          out.push(bits(xs), bits(told.map((r) => r.shown)), JSON.stringify(told.map((r) => [...(r.picks ?? [])])), bits(own));
        }
        assert.equal(kept.count, 89);
        // A conversation gone on from another's start, with more room.
        const more = goOn(s, kept, 300, on, 21);
        out.push(bits(layer.attend(words(2, 99), more)));
        assert.throws(() => layer.attend(words(1, 5), { ...reading(s, 8, on), count: 8 }), /room for 8 words/);
      }
      out.push(bits(await wanted(from, words(3, 7), s, 256, mats)));
      said.push(out);
    }
    assert.ok(reading(s, 8, crews[1]).past instanceof Past, 'the long jobs were used');
    assert.ok(!(reading(s, 8, crews[0]).past instanceof Past), 'and the small steps were not them');
    assert.deepEqual(said[1], said[0]);
    assert.deepEqual(said[2], said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});
