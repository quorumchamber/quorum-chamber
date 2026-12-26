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
import type { Picked } from '../src/glm/seek.ts';
import { MOST } from '../src/glm/stretch.ts';

const s: FloorShape = { hidden: 128, heads: 14, qRank: 64, kvRank: 64, nope: 64, rope: 8, value: 32, theta: 1e4, eps: 1e-5, wide: 192, inter: 64, experts: 11, called: 3, scale: 1.8, layers: 2, dense: 1, vocab: 700, window: 512 };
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
        const layer = await FloorLayer.read(from, l, ling, mats), kept = reading(ling, 200, l), look = (t: number, seed: number) => out.push(bits(layer.attend(words(t, seed), kept)));
        for (const [k, t] of [1, 1, 3, 11, 64, 2].entries()) look(t, k);
        // A guess of seven words of which three were right, then all of one that was wrong, then none.
        for (const right of [3, 0, 6]) { const was = kept.count; look(7, 20 + right); kept.count = was + right; look(1, 30 + right); look(5, 40); }
        const more = goOn(ling, kept, 300, kept.count, false, l);
        out.push(bits(layer.attend(words(2, 99), more)), JSON.stringify(layer.routes(words(2, 98)).map((r) => [...(r.picks ?? [])])));
      }
      said.push(out);
    }
    assert.deepEqual(said[1], said[0]);
    assert.deepEqual(said[2], said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});

test('a layer in long jobs has the bits of one in small steps, however many threads and words', { skip: !native }, async () => {
  const crews = [await FloorThreads.open(1, widest(s)), ...await Promise.all([1, 2, 3].map((n) => FloorThreads.open(n, widest(s), 0, native)))]; // four heads to a piece, two, one
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const mats = packed(from, { shape: s, threads: on }), out: string[] = [];
      for (const l of [0, 1]) {
        const layer = await FloorLayer.read(from, l, s, mats), kept = reading(s, 200);
        // One word, a few, more than a product takes at once, more than a stretch takes at once.
        for (const [k, t] of [1, 3, 11, MOST + 9, 1].entries()) {
          const xs = layer.attend(words(t, k), kept), told = layer.routes(xs), own = layer.share(told.map((r) => r.shown));
          assert.equal(told[0].picks?.size ?? 0, l ? s.called : 0);
          out.push(bits(xs), bits(told.map((r) => r.shown)), JSON.stringify(told.map((r) => [...(r.picks ?? [])])), bits(own));
        }
        assert.equal(kept.count, 89);
        // A conversation gone on from another's start, with more room.
        const more = goOn(s, kept, 300, 21);
        out.push(bits(layer.attend(words(2, 99), more)));
        assert.throws(() => layer.attend(words(1, 5), { ...reading(s, 8), count: 8 }), /room for 8 words/);
      }
      out.push(bits(await wanted(from, words(3, 7), s, 256, mats)));
      said.push(out);
    }
    for (const other of said.slice(1)) assert.deepEqual(other, said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});

test('a layer walked twice, whose second lap sees all of the first and a few words of its own, has the same bits in long jobs', { skip: !native }, async () => {
  const twice: FloorShape = { ...s, loop: { before: 1, layers: 1, laps: 2, window: 10 } }, crews = await Promise.all([[1], [1, 0, native], [2, 0, native], [3, 0, native]].map(([n, more, by]) => FloorThreads.open(n as number, widest(twice), more as number, by as string)));
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const layer = await FloorLayer.read(from, 1, twice, packed(from, { shape: twice, threads: on })), first = reading(twice, 120), second = reading(twice, 120), out: string[] = [];
      for (const [k, t] of [1, 5, 9, 70, 1].entries()) { layer.attend(words(t, k), first); out.push(bits(layer.attend(words(t, k + 50), second, first))); }
      said.push(out, [bits(layer.attend(words(3, 9), { ...second, count: 86 }, undefined))]);
    }
    for (let k = 2; k < said.length; k += 2) assert.deepEqual(said.slice(k, k + 2), said.slice(0, 2));
    assert.notEqual(said[0].at(-1), said[1][0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});

test('a second lap that looks where the first one\'s index said, and at a few words of its own, has the same bits in long jobs', { skip: !native }, async () => {
  const far: FloorShape = { ...s, index: { heads: 6, head: 64, keep: 20, first: 0, every: 2 }, loop: { before: 0, layers: 2, laps: 2, window: 6 } }, crews = await Promise.all([[1], [1, 0, native], [3, 0, native]].map(([n, more, by]) => FloorThreads.open(n as number, widest(far), more as number, by as string | undefined)));
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const layer = await FloorLayer.read(from, 0, far, packed(from, { shape: far, threads: on })), first = reading(far, 200, 0), second = reading(far, 200), out: string[] = [];
      for (const [k, t] of [3, 14, 9, 1, MOST + 11].entries()) {
        const picked: Picked = Array.from({ length: t }, () => null);
        out.push(bits(layer.attend(words(t, k), first, undefined, picked)), bits(layer.attend(words(t, k + 50), second, first, picked)));
      }
      said.push(out);
    }
    for (const other of said.slice(1)) assert.deepEqual(other, said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});

test('a layer that looks where an index says, its own or the one before, has the same bits in long jobs', { skip: !native }, async () => {
  const far: FloorShape = { ...s, index: { heads: 6, head: 64, keep: 20, first: 0, every: 2 } }, crews = await Promise.all([[1], [1, 0, native], [2, 0, native], [3, 0, native]].map(([n, more, by]) => FloorThreads.open(n as number, widest(far), more as number, by as string)));
  try {
    const said: string[][] = [];
    for (const on of crews) {
      const mats = packed(from, { shape: far, threads: on }), two = await Promise.all([0, 1].map((l) => FloorLayer.read(from, l, far, mats))), pasts = [0, 1].map((l) => reading(far, 400, l)), out: string[] = [];
      // Up to the last word that sees everything, over it in one go, one at a time, and more than a stretch takes at once.
      for (const [k, t] of [3, 14, 9, 1, 1, MOST + 11, 5].entries()) {
        const picked: Picked = Array.from({ length: t }, () => null);
        let xs: Float64Array[] = words(t, k);
        two.forEach((layer, l) => { xs = layer.attend(xs, pasts[l], undefined, picked); out.push(bits(xs)); });
        out.push(JSON.stringify(picked.map((p) => p && [...p])));
        assert.equal(picked.filter(Boolean).length, Math.min(t, Math.max(0, pasts[0].count - 20)));
      }
      const more = goOn(far, pasts[0], 500, 60, false, 0);
      out.push(bits(two[0].attend(words(2, 99), more)));
      said.push(out);
    }
    for (const other of said.slice(1)) assert.deepEqual(other, said[0]);
  } finally { await Promise.all(crews.map((c) => c.close())); }
});
