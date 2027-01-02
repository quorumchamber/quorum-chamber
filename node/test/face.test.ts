// A seat's face in a terminal has to be the face the site draws: the same 256 places, lit by the same bits, none of them on top of another.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkSays, foldAll, seatPath } from '../src/check.ts';
import { faceLines, grid, litBy, PLACES } from '../src/face.ts';
import { litBy as siteLit, PLACES as SITE } from '../../web/src/lib/face.ts';

const prints = readFileSync(new URL('../../web/public/glm-5.2.prints', import.meta.url)), at = (seat: number) => prints.subarray(seat * 32, seat * 32 + 32);

test('the places and the lit bits are the ones the site uses', () => {
  assert.deepEqual(PLACES, SITE);
  for (const seat of [0, 1, 7231, 19_199]) assert.deepEqual(litBy(at(seat)), siteLit(at(seat).toString('hex')), `seat ${seat}`);
  assert.equal(at(7231).toString('hex').slice(0, 8), 'e1654f05');
  assert.equal(litBy(at(7231)).filter(Boolean).length, 134);
});

test('every place gets a half character of its own, and the floor sits under the middle', () => {
  for (const width of [73, 77, 101]) {
    const g = grid(width), cells = new Set(g.at.map((p) => p.half * width + p.col));
    assert.equal(cells.size, 256, `width ${width}`);
    assert.ok(!cells.has(g.floor.half * width + g.floor.col));
    assert.ok(g.at.every((p) => p.col >= 0 && p.col < width && p.half >= 0 && p.half < g.rows));
  }
});

test('the face is 19 lines no wider than the terminal, and a dim place for every 0', () => {
  const lines = faceLines(at(7231)), plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  assert.equal(lines.length, 19);
  assert.ok(plain.every((l) => l.length <= 75));
  const marks = (re: RegExp) => lines.join('').match(re)?.length ?? 0;
  assert.equal(marks(/\x1b\[38;5;238[m;]/g) + marks(/;48;5;238m/g), 256 - 134);
});

test('check draws the face above the seat line only when it is given one', () => {
  const list = prints, f = foldAll(list), s = seatPath(list, 7231, f.root), chain = { root: f.root, slot: 1 };
  const bare = checkSays(f, chain, { seat: s, cli: 'npx quorumchamber' }), drawn = checkSays(f, chain, { color: true, seat: s, face: faceLines(s.print), cli: 'npx quorumchamber' });
  assert.doesNotMatch(bare, /face/);
  assert.match(drawn, /Seat 7,231's face: a light for every 1 in its print/);
  assert.ok(drawn.indexOf('▀') < drawn.indexOf('Seat 7,231 is expert 63 of layer 31'));
  assert.match(drawn, /seats can be claimed now/);
});
