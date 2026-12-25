import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { joined, Mural, pack, unpack } from '../src/real/mural.ts';

const text = readFileSync(new URL('../src/real/carol.txt', import.meta.url), 'utf8');
/** Pieces cut the way a tokenizer cuts them: a word with the space before it, a long one in several, line breaks by themselves. */
const cut = (s: string) => [...s.matchAll(/\n+|[^\S\n]*\S+/g)].flatMap(([w]) => (w.trim().length > 6 ? [w.slice(0, 4), w.slice(4)] : [w]));

test('the words are the ones spaces leave, and each has a token', () => {
  const pieces = cut(text), words = text.trim().split(/\s+/), m = new Mural(pieces.map((_, i) => i), (t) => pieces[t]);
  assert.equal(m.words, words.length);
  assert.equal(m.words, 28_435);
  const first = new Map<number, number>();
  m.wordOf.forEach((w, t) => { if (w >= 0 && !first.has(w)) first.set(w, t); });
  assert.equal(first.size, words.length);
  for (const [w, t] of first) assert.ok(words[w].startsWith(pieces[t].trim()), words[w]);
});

test('colors are kept, packed small, and read back only for the same book', () => {
  const pieces = cut(text.slice(0, 4000)), tokens = pieces.map((_, i) => i), say = (t: number) => pieces[t], m = new Mural(tokens, say);
  const some = tokens.filter((t) => m.wordOf[t] >= 0);
  assert.equal(m.paint(some[0], 0), m.wordOf[some[0]]);
  assert.equal(m.paint(some[0], 7), -1);
  m.paint(some.at(-1)!, 1023);
  const kept = { words: m.words, by: pack(m.bytes()), at: 24 }, again = new Mural(tokens, say, kept);
  assert.ok(kept.by.length < 100);
  assert.deepEqual([again.done, again.by[0], again.by[m.words - 1]], [2, 1, 1024]);
  assert.deepEqual([...unpack(kept.by)], [...m.by]);
  assert.equal(new Mural(tokens, say, { ...kept, words: 3 }).done, 0);
  assert.equal(new Mural(tokens, say, { ...kept, by: '!!!!' }).done, 0);
  assert.equal(m.bare(0, tokens.length), m.words - 2);
});

test('the page has the same book', () => {
  assert.equal(readFileSync(new URL('../../web/public/carol.txt', import.meta.url), 'utf8'), text);
});

test('two savings of the book make one, and the older color of a word stays', () => {
  const kept = (...by: number[]) => ({ words: 4, by: pack(new Uint8Array(Uint16Array.from(by).buffer)), at: by.length }), both = joined(kept(5, 0, 7, 0), { ...kept(9, 3, 0, 0), at: 12 });
  assert.deepEqual([[...unpack(both.by)], both.at, both.words], [[5, 3, 7, 0], 12, 4]);
  const other = { ...kept(1, 0, 0, 0), words: 9 };
  assert.equal(joined(other, both), both, 'another book');
  assert.equal(joined(undefined, both), both);
});
