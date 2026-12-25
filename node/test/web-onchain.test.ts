// The page at /onchain/ folds the fingerprints itself and reads the model's account itself. Both have to agree with what this
// package puts on chain.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { merkleTree } from '../src/model/merkle.ts';

const web = new URL('../../web/', import.meta.url), site = (file: string) => import(new URL(`src/lib/${file}`, web).href);
const { fold, hashAt, hex, unpackTold, wordsOf, EXPERTS, LAYERS, SEATS } = await site('onchain.ts'), { ROOT } = await site('sit.ts');
const prints = new Uint8Array(readFileSync(new URL('public/olmoe.prints', web))), told = JSON.parse(readFileSync(new URL('src/data/told.json', web), 'utf8'));
const leaves = (b: Uint8Array) => Array.from({ length: b.length / 32 }, (_, i) => Buffer.from(b.subarray(i * 32, i * 32 + 32)));

test('the 1,024 fingerprints fold, ten times, into the number on chain', async () => {
  const rows = await fold(prints);
  assert.deepEqual(rows.map((r: Uint8Array) => r.length / 32), [1024, 512, 256, 128, 64, 32, 16, 8, 4, 2, 1]);
  assert.equal(hex(rows.at(-1)), hex(ROOT));
  const proof = merkleTree(leaves(prints)).proof(617);
  proof.forEach((h, d) => assert.equal(hashAt(rows, d, (617 >> d) ^ 1), h.toString('hex')));
});

test('any number of seats folds the way the package does it, and one changed bit does not', async () => {
  for (const n of [1, 2, 3, 5, 12, 77]) {
    const some = prints.slice(0, n * 32), rows = await fold(some);
    assert.equal(hex(rows.at(-1)), merkleTree(leaves(some)).root.toString('hex'), `${n} seats`);
  }
  const bad = prints.slice();
  bad[617 * 32 + 5] ^= 1;
  assert.notEqual(hex((await fold(bad)).at(-1)), hex(ROOT));
  await assert.rejects(fold(prints.slice(0, 33)), /not a list/);
});

test('the kept answer reads back as words, each with the seats called for it', () => {
  const tokens = unpackTold(told), words = wordsOf(tokens);
  assert.equal(words.map((w: { text: string }) => w.text).join(' '), told.tokens.join('').trim());
  assert.ok(tokens.every((t: { e: number[][] }) => t.e.length === LAYERS && t.e.every((l) => l.length === 8 && new Set(l).size === 8 && l.every((x) => x < EXPERTS))));
  assert.equal(words.reduce((n: number, w: { calls: number }) => n + w.calls, 0), told.tokens.length * 128);
  for (const w of words) assert.ok(w.seats.length >= 128 && w.seats.at(-1)! < SEATS && w.seats.every((s: number, i: number) => !i || s > w.seats[i - 1]));
});

test('a word that came in pieces has the seats of every piece, and punctuation stays with its word', () => {
  const e = (x: number) => Array.from({ length: LAYERS }, () => [x]);
  const words = wordsOf([{ text: ' grav', e: e(1) }, { text: 'ity', e: e(2) }, { text: '.', e: e(2) }, { text: '\n\n', e: e(3) }, { text: 'So', e: e(4) }]);
  assert.deepEqual(words.map((w: { text: string; calls: number }) => [w.text, w.calls]), [['gravity.', 48], ['So', 16]]);
  assert.equal(words[0].seats.length, 32);
});
