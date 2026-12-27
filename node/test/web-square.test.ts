import assert from 'node:assert/strict';
import { test } from 'node:test';

// Loaded by address, because the site is compiled under its own rules.
type Part = { name: string; tokens: number; files: number };
const { fillSquare, reach } = (await import(new URL('../../web/src/lib/square.ts', import.meta.url).href)) as {
  fillSquare: (g: { fillStyle: string; fillRect: (x: number, y: number, w: number, h: number) => void }, left: number, top: number, size: number, ps: Part[], all: number, part?: number, empty?: string) => void;
  reach: (all: number) => { big: string; rest: string };
};
const WHOLE = 1_048_576;
/** Every cell that was drawn: its color and where it ends. */
const drawn = (ps: Part[], part = 1) => {
  const cells: { color: string; right: number; bottom: number }[] = [], pen = { fillStyle: '', fillRect(x: number, y: number, w: number, h: number) { cells.push({ color: pen.fillStyle, right: x + w, bottom: y + h }); } };
  fillSquare(pen, 0, 0, 780, ps, ps.reduce((n, p) => n + p.tokens, 0), part, 'none'); return cells;
};

test('the square is filled as far as the project goes, folder by folder', () => {
  const half = drawn([{ name: 'src', tokens: WHOLE / 4, files: 3 }, { name: 'docs', tokens: WHOLE / 4, files: 1 }]);
  assert.equal(half.length, 64 * 64); assert.equal(half.filter((c) => c.color === 'none').length, 64 * 32);
  assert.equal(new Set(half.map((c) => c.color)).size, 3); assert.equal(half.findIndex((c) => c.color !== half[0].color), 64 * 16);
  const long = drawn([{ name: 'all', tokens: WHOLE * 7.1, files: 9 }]);
  assert.equal(long.length, 8 * 24 * 24, 'eight squares for a project 7.1 times as long');
  assert.ok(long.every((c) => c.right <= 780 && c.bottom <= 780), 'nothing is drawn past the edge');
  assert.equal(drawn([{ name: 'all', tokens: WHOLE, files: 1 }], 0).filter((c) => c.color !== 'none').length, 0);
});

test('the large figure says how a project compares', () => {
  for (const [x, big] of [[0.0002, '<0.1%'], [0.004, '0.4%'], [0.066, '7%'], [0.479, '48%'], [0.999, '100%'], [1, '100%'], [1.043, '1.04×'], [7.149, '7.1×'], [14.9, '15×'], [2400, '2,400×']] as const) assert.equal(reach(WHOLE * x).big, big, String(x));
  assert.match(reach(WHOLE / 2).rest, /^of what/); assert.match(reach(WHOLE * 2).rest, /^as much as/);
});
