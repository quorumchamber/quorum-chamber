import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Keeper } from '../src/glm/keeper.ts';
import { warm } from '../../web/src/lib/warm.ts';

test('an expert is worth one a call, a fifth less each time its layer is asked without it, and other layers do not age it', () => {
  const k = new Keeper(3, 4);
  k.called([0, 1]); k.called([0, 2]); k.called([4]); k.called([8]); k.called([8]); k.called([8]);
  // 0: 1.8. 1: 0.8. 2: 1. 4: 1. 8: 2.44. Nobody ever asked 3.
  assert.deepEqual(k.least([0, 1, 2, 3, 4, 8], 6, 0), [3, 1, 2, 4, 0, 8], 'of 2 and 4, worth the same, the layer just asked comes round last');
  assert.deepEqual(k.least([0, 1, 2, 3, 4, 8], 6, 2), [3, 1, 4, 2, 0, 8]);
  assert.deepEqual(k.least([8, 2, 0], 1, 0), [2]); assert.deepEqual(k.least([8], 3, 0), [8]); assert.deepEqual(k.least([8], 0, 0), []);
});

test('the few worth least are the same few as after sorting all of them', () => {
  const k = new Keeper(5, 8); let s = 7; const next = (n: number) => (s = (s * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) { const l = next(5); k.called([...new Set([next(8), next(8), next(8)])].map((e) => l * 8 + e)); }
  const all = Array.from({ length: 40 }, (_, i) => i), sorted = k.least(all, 40, 2);
  assert.deepEqual([...sorted].sort((a, b) => a - b), all);
  for (let n = 1; n < 40; n++) assert.deepEqual(k.least(all, n, 2), sorted.slice(0, n));
});

test('memory for fewer experts than one word calls still has some of the next word, where dropping the one used longest ago has none', () => {
  const run = JSON.parse(readFileSync(new URL('../../web/src/data/poem.json', import.meta.url), 'utf8')) as { picks: string; words: { word: string }[] }, picks = new Uint8Array(Buffer.from(run.picks, 'base64'));
  const got = warm(picks, 427), here = new Set<number>(); let old = 0;
  picks.forEach((e, i) => { const seat = Math.floor((i % 600) / 8) * 256 + e; if (here.delete(seat)) old++; else if (here.size === 427) here.delete(here.values().next().value!); here.add(seat); });
  assert.equal(old, 0); assert.ok(got.at(-1)! > 120, `${got.at(-1)} of 600`);
});

test('the site carries the same file', () => {
  assert.equal(readFileSync(new URL('../../web/src/lib/keeper.ts', import.meta.url), 'utf8'), readFileSync(new URL('../src/glm/keeper.ts', import.meta.url), 'utf8'));
});
