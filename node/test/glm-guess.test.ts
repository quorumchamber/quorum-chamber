import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goOn, type FloorShape, type Source } from '../src/glm/floor.ts';
import { Guesser, type AskGuesser } from '../src/glm/guess.ts';

const s: FloorShape = { hidden: 32, heads: 2, qRank: 16, kvRank: 8, nope: 12, rope: 4, value: 16, theta: 1e4, eps: 1e-5, wide: 48, inter: 16, experts: 6, called: 2, scale: 2.5, layers: 3, dense: 1, vocab: 50, window: 64 };
const some = (n: number, by: number, size = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin((i + 1) * 12.9898 + by * 78.233) * size);
const asked: string[] = [];
const from: Source = {
  vector: async (name, n) => { asked.push(name); return name.includes('bias') ? new Float32Array(n) : some(n, name.length, 0.2).map((v) => 1 + v); },
  rows: async (name, a, b, _rows, cols) => { asked.push(name); return some((b - a) * cols, name.length + a, 1 / Math.sqrt(cols)); },
};
const ask: AskGuesser = async (e, shown) => shown.map((x) => x.map((v, i) => Math.tanh(v * (e + 1)) * Math.cos(i)));
const word = (by: number) => Float64Array.from(some(s.hidden, by));

test('the guesser is the layer after the last one, and says the same whether it is asked word by word or all at once', async () => {
  const g = await Guesser.read(from, s), steps = [1, 2, 3, 4].map((k) => ({ thought: word(k + 10), word: word(k) }));
  assert.ok(asked.length > 10 && asked.every((n) => n.startsWith('model.layers.3.')), 'nothing but its own layer is read');
  const together = g.room(8), alone = g.room(8), all = await g.think(steps.map((x) => ({ ...x, kept: together })), ask), one: Float64Array[] = [];
  for (const x of steps) one.push(...await g.think([{ ...x, kept: alone }], ask));
  assert.deepEqual(all, one);
  assert.equal(together.count, 4);
  assert.notDeepEqual((await g.think([{ thought: steps[0].word, word: steps[0].thought, kept: g.room(8) }], ask))[0], all[0], 'the word and the thought are not the same to it');
});

test('guessing on from one word leaves the others where they were', async () => {
  const g = await Guesser.read(from, s), kept = g.room(8), steps = [1, 2, 3].map((k) => ({ thought: word(k + 10), word: word(k), kept }));
  const [first] = await g.think(steps, ask), again = goOn(s, kept, 8, undefined, 1);
  const forked = await g.think([{ thought: word(12), word: word(2), kept: again }], ask), straight = g.room(8);
  await g.think([{ ...steps[0], kept: straight }], ask);
  assert.deepEqual(forked, await g.think([{ thought: word(12), word: word(2), kept: straight }], ask));
  assert.equal(kept.count, 3);
  assert.equal(first.length, s.hidden);
});
