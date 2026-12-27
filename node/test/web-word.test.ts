// The page at /word/ folds the fingerprints itself and reads the model's account itself. Both have to agree with what this
// package puts on chain.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACCOUNT, bitmapLen, decodeModel } from '../src/chain/program.ts';
import { merkleTree } from '../src/model/merkle.ts';

const web = new URL('../../web/', import.meta.url), site = (file: string) => import(new URL(`src/lib/${file}`, web).href);
const { climb, fold, hashAt, hex, readModel, unpackTold, wordsOf, EXPERTS, LAYERS, SEATS } = await site('wordtrace.ts'), { ROOT } = await site('sit.ts');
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

test('GLM-5.2: the 19,200 fingerprints fold, fifteen times, into the number listed on Solana', async () => {
  const kept = JSON.parse(readFileSync(new URL('../../docs/glm/weights-root.json', import.meta.url), 'utf8'));
  const rows = await fold(new Uint8Array(readFileSync(new URL('public/glm-5.2.prints', web))));
  assert.equal(rows.length - 1, 15);
  assert.equal(rows[0].length / 32, 19200);
  assert.equal(hex(rows.at(-1)), kept.root);
  assert.equal(kept.root, '47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a');
  // One seat's own fingerprint and fifteen neighbors come to the same number, at every edge of the rows too.
  for (const seat of [0, 1, 7231, 13421, 19198, 19199]) {
    const own = rows[0].slice(seat * 32, seat * 32 + 32);
    assert.equal(hex(await climb(own, seat, rows)), kept.root, `seat ${seat}`);
    const bad = own.slice(); bad[31] ^= 1;
    assert.notEqual(hex(await climb(bad, seat, rows)), kept.root);
    assert.notEqual(hex(await climb(own, seat ^ 1, rows)), kept.root, 'the right piece in the wrong seat');
  }
});

test('the page reads a model account the way the package does, open or closed', () => {
  for (const open of [true, false]) {
    const b = Buffer.alloc(89 + 1 + 4 + bitmapLen(19200) + 4 + 4 + 8 + 1);
    ACCOUNT.Model.copy ? ACCOUNT.Model.copy(b, 0) : b.set(ACCOUNT.Model, 0);
    b.writeUInt16LE(1, 8); b.write('GLM-5.2', 10); b.fill(0x47, 42, 74);
    b.writeUInt16LE(78, 74); b.writeUInt16LE(3, 76); b.writeUInt16LE(256, 78); b[80] = 8; b.writeUInt32LE(6144, 81); b.writeUInt32LE(20094976, 85);
    b[89] = open ? 1 : 0; b.writeUInt32LE(bitmapLen(19200), 90);
    const theirs = decodeModel(b), ours = readModel(new Uint8Array(b));
    assert.deepEqual(ours, { name: theirs.name, root: Buffer.from(theirs.weightsRoot).toString('hex'), seats: 19200, open: theirs.active });
    assert.equal(ours.open, open);
  }
});
