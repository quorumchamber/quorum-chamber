import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLines, flashSays, glow, litSeats } from '../../web/src/lib/flash-picture.ts';

test('the board picture counts the different seats that answered, out of all 2,944', () => {
  const hits = new Uint16Array(2944); hits[0] = 9; hits[5] = 1; hits[2943] = 4;
  assert.equal(litSeats(hits), 3);
  assert.equal(flashSays({ question: 'Why?', hits, words: 3, calls: 14, rate: 9 }), 'I asked GLM-4.7-Flash a question. It used 3 of its 2,944 seats to answer.');
});

test('a seat shows by how often it was called against the busiest, and stays dark if never', () => {
  const hits = new Uint16Array(2944); hits[0] = 16; hits[1] = 4; hits[2] = 1;
  const g = glow(hits);
  assert.equal(g.length, 2944);
  assert.deepEqual([g[0], g[1], g[2], g[3]], [1, 0.5, 0.25, 0]);
  assert.deepEqual(glow(new Uint16Array(2944)).filter((v) => v > 0), []);
});

test('a long question is cut into the lines that fit and ends with an ellipsis', () => {
  const fits = (l: string) => l.length <= 12;
  assert.deepEqual(fitLines('why is the sky blue', fits, 4), ['why is the', 'sky blue']);
  assert.deepEqual(fitLines('one two three four five six seven eight nine ten', fits, 2), ['one two', 'three four…']);
  assert.deepEqual(fitLines('  spaced   out  ', fits, 3), ['spaced out']);
});
