import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { keptAs, pitchFor, READS } from '../../web/src/lib/book.ts';

const text = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the floor and the site have the same book open', () => {
  assert.equal(text('../src/real/book.json'), text('../../web/src/data/book.json'));
  const book = text(`../src/real/${READS.id}.txt`);
  assert.equal(book, text(`../../web/public/${READS.id}.txt`));
  assert.equal(book.trim().split(/\s+/).length, READS.words);
  assert.equal(book.match(/gutenberg|copyright|https?:|\r|\t| {2}/i), null);
  // Paragraphs are one line each, with an empty one between them: that is how the page finds where one ends.
  assert.ok(!/[^\n]\n[^\n]/.test(book) && !/\n{3}/.test(book));
});

test('The Waves is nobody’s but everybody’s from January 1, 2027, and not here before', () => {
  if (Date.now() >= Date.UTC(2027, 0, 1, 10)) return;
  for (const p of ['../src/real/waves.txt', '../../web/public/waves.txt']) assert.ok(!existsSync(new URL(p, import.meta.url)), p);
});

test('a long book still fits on about a screen, and its colors are kept apart from another’s', () => {
  const tall = (width: number, words: number) => { const p = pitchFor(width, words); return Math.ceil(words / Math.floor(width / p)) * p; };
  assert.deepEqual([[1100, 28_435], [1100, 77_141], [358, 28_435], [358, 77_141]].map(([w, n]) => tall(w, n) < 900), [true, true, true, true]);
  assert.equal(keptAs(READS.id === 'carol' ? READS : { ...READS, id: 'carol' }), 'quorum.book');
  assert.equal(keptAs({ ...READS, id: 'waves' }), 'quorum.book.waves');
});
