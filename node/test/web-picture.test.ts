import assert from 'node:assert/strict';
import { test } from 'node:test';

// Loaded by address, because the site is compiled under its own rules.
const { fold, plain, inLayers } = (await import(new URL('../../web/src/lib/fold.ts', import.meta.url).href)) as {
  fold: (text: string, wide: number, most: number, width: (t: string) => number) => string[];
  plain: (t: string) => string;
  inLayers: (seats: number[], layers: number, experts: number) => [string, string];
};

const wide = (t: string) => [...t].length;

test('an answer is told as plain text on the picture', () => {
  assert.equal(plain('Here:\n```js\nlet a = 1;\n```\n**Done**, really.'), 'Here: let a = 1; Done, really.');
  assert.equal(plain('  one\n\n two  '), 'one two');
});

test('lines fit, and what does not fit ends in an ellipsis', () => {
  assert.deepEqual(fold('six machines answer', 8, 5, wide), ['six', 'machines', 'answer']);
  assert.deepEqual(fold('one two three four five six', 9, 2, wide), ['one two', 'three…']);
  assert.deepEqual(fold('abcdefghijkl', 5, 5, wide), ['abcde', 'fghij', 'kl'], 'a word longer than the line is broken');
  assert.deepEqual(fold('', 5, 3, wide), []);
  for (const t of ['a, b. c; d: e f g h i j k l m n', 'incomprehensibilities of it all in one go']) for (const w of [4, 7, 11]) {
    const got = fold(t, w, 3, wide);
    assert.ok(got.length <= 3 && got.every((l) => wide(l) <= w), JSON.stringify(got));
  }
});

test('a holder’s layers are said the way a person says them', () => {
  const run = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  assert.deepEqual(inLayers([717], 16, 64), ['My layer', '12']);
  assert.deepEqual(inLayers(run(53, 117), 16, 64), ['My layers', '1 and 2']);
  assert.deepEqual(inLayers(run(0, 200), 16, 64), ['My layers', '1 to 4']);
  assert.deepEqual(inLayers([900, 3, 300], 16, 64), ['My layers', '3 of 16']);
  assert.deepEqual(inLayers(run(0, 1024), 16, 64), ['My layers', 'all 16']);
});
