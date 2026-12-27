import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { again, warm } from '../../web/src/lib/warm.ts';

test('an expert that was used stays until the room is needed, the one used longest ago leaves first', () => {
  // One layer, two calls a word.
  const p = Uint8Array.from([1, 2, 1, 3, 2, 3, 1, 2]);
  assert.deepEqual(warm(p, 9, 1, 2), [0, 1, 2, 2]);
  assert.deepEqual(warm(p, 2, 1, 2), [0, 1, 1, 0]);
  assert.deepEqual(warm(p, 0, 1, 2), [0, 0, 0, 0]);
  assert.equal(again(p, 1, 1, 2), 0.5);
});

test('what the page and the post say of the calls GLM-5.2 made', () => {
  const run = JSON.parse(readFileSync(new URL('../../web/src/data/poem.json', import.meta.url), 'utf8')) as { picks: string; words: { word: string }[] }, picks = new Uint8Array(Buffer.from(run.picks, 'base64'));
  const second = run.words.findIndex((w) => w.word === '\n') + 1, ready = (seats: number) => { const l = warm(picks, seats).slice(second); return Math.round((100 * l.reduce((a, b) => a + b, 0)) / (600 * l.length)); };
  assert.equal(picks.length, 600 * run.words.length); assert.deepEqual([427, 854, 1282, 1709, 3419, 6839].map(ready), [0, 26, 38, 44, 62, 69]);
  assert.equal(Math.round(100 * again(picks, 4)), 50); assert.equal(Math.round(100 * (1 - (1 - 8 / 256) ** 4)), 12, 'if it picked blindly');
});
