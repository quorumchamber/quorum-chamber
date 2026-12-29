import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { again, part, warm } from '../../web/src/lib/warm.ts';

test('an expert that was used stays until the room is needed', () => {
  // One layer, two calls a word.
  const p = Uint8Array.from([1, 2, 1, 3, 2, 3, 1, 2]);
  for (const last of [false, true]) { assert.deepEqual(warm(p, 9, last, 1, 2), [0, 1, 2, 2]); assert.deepEqual(warm(p, 2, last, 1, 2), [0, 1, 1, 1]); assert.deepEqual(warm(p, 0, last, 1, 2), [0, 0, 0, 0]); }
  // Three layers that ask the same expert every word, and room for two. The one used longest ago is always the next one asked for.
  const q = new Uint8Array(12).fill(1);
  assert.deepEqual(warm(q, 2, true, 3, 1), [0, 0, 0, 0]); assert.deepEqual(warm(q, 2, false, 3, 1), [0, 1, 1, 1]);
  assert.equal(again(p, 1, 1, 2), 0.5);
});

test('what the page and the post say of the calls GLM-5.2 made', () => {
  const run = JSON.parse(readFileSync(new URL('../../web/src/data/poem.json', import.meta.url), 'utf8')) as { picks: string; words: { word: string }[] }, picks = new Uint8Array(Buffer.from(run.picks, 'base64'));
  const second = run.words.findIndex((w) => w.word === '\n') + 1, ready = (seats: number, last = false) => { const l = warm(picks, seats, last).slice(second); return Math.round((100 * l.reduce((a, b) => a + b, 0)) / (600 * l.length)); };
  assert.equal(picks.length, 600 * run.words.length); const rooms = [427, 854, 1282, 1709, 3419, 6839];
  assert.deepEqual(rooms.map((r) => ready(r)), [27, 37, 45, 49, 63, 69]); assert.deepEqual(rooms.map((r) => ready(r, true)), [0, 26, 38, 44, 62, 69]);
  assert.equal(Math.round(100 * again(picks, 4)), 50); assert.equal(Math.round(100 * (1 - (1 - 8 / 256) ** 4)), 12, 'if it picked blindly');
});

test('the shared helper the page and its per-memory addresses use gives the same figures', () => {
  const run = JSON.parse(readFileSync(new URL('../../web/src/data/poem.json', import.meta.url), 'utf8')) as { picks: string; words: { word: string }[] }, picks = new Uint8Array(Buffer.from(run.picks, 'base64'));
  const second = run.words.findIndex((w) => w.word === '\n') + 1;
  assert.deepEqual([427, 854, 1282, 1709, 3419, 6839].map((r) => part(warm(picks, r), second)), [27, 37, 45, 49, 63, 69]);
});
