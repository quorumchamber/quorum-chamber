// Two honest seats on different computers have to give the same bits. The prints below come from x86 Node, where the
// answers were first agreed; this file has to pass on every machine that can hold a seat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { exp } from '../src/model/exp.ts';
import { TOY, expertWeights, ffn, seatCountOf } from '../src/model/toy.ts';

const draw = (state: number) => () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const bytes = (a: Float64Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

test('exp gives the same bits on every machine', () => {
  const rnd = draw(7), out = Float64Array.from({ length: 200000 }, (_, i) => exp((rnd() - 0.5) * [4, 40, 1390][i % 3]));
  assert.equal(createHash('sha256').update(bytes(out)).digest('hex').slice(0, 16), 'b9bc5c731adfa843');
});

test('exp is right at its edges, and close to Math.exp everywhere', () => {
  assert.equal(exp(0), 1);
  assert.equal(exp(1), Math.E);
  assert.equal(exp(-Infinity), 0);
  assert.equal(exp(Infinity), Infinity);
  assert.ok(Number.isNaN(exp(NaN)));
  for (const edge of [0.3465735912322998, 1.0397205352783203, 3.725290298461914e-9, 699.9999, 700]) for (const x of [edge, -edge, edge * (1 + 2 ** -52), edge * (1 - 2 ** -52)]) {
    assert.ok(Math.abs(exp(x) / Math.exp(x) - 1) < 4e-16, `${x}`);
    if (process.arch === 'x64') assert.equal(exp(x), Math.exp(x));
  }
});

test('all 80 seats answer with the same bits on every machine', () => {
  const rnd = draw(7), h = createHash('sha256');
  for (let seat = 0; seat < seatCountOf(TOY); seat++) {
    const w = expertWeights(TOY, seat);
    for (let i = 0; i < 50; i++) {
      const x = Float64Array.from({ length: TOY.hidden }, () => (rnd() - 0.5) * 3.4);
      if (i < 4) h.update(bytes(ffn(w, x, TOY.hidden, TOY.inter)));
    }
  }
  assert.equal(h.digest('hex').slice(0, 16), 'b39322a7eb415e14');
});

test('the site carries the same files', () => {
  for (const file of ['exp.ts', 'toy.ts']) assert.equal(readFileSync(new URL(`../../web/src/lib/${file}`, import.meta.url), 'utf8'), readFileSync(new URL(`../src/model/${file}`, import.meta.url), 'utf8'), file);
});
