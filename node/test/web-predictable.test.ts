import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beside, friendIn, MOST, score, settle, surprise, tidy, type Foreseen } from '../../web/src/lib/predictable.ts';

const shown = JSON.parse(readFileSync(new URL('../../web/src/data/predictable.json', import.meta.url), 'utf8')) as { text: string; words: Foreseen[] };
const miss = (word: string, said: string, sure: number): Foreseen => ({ word, said, sure, seen: false, chance: 0.01 }), hit = (word: string): Foreseen => ({ word, seen: true, chance: 0.9 });

test('the example on the page is a whole reading, one entry a word', () => {
  assert.deepEqual(shown.words.map((w) => w.word), shown.text.split(' '));
  assert.deepEqual(score(shown.words), { of: 12, seen: 7, percent: 58 });
  assert.deepEqual(surprise(shown.words), { after: 'dog to play the', said: 'piano', word: 'accordion', sure: 74 });
});

test('the first word and lone marks are not counted', () => {
  assert.deepEqual(score([{ word: 'My', given: true, seen: false, chance: 0 }, hit('cat'), { word: '—', mark: true, seen: false, chance: 0 }, miss('sings', 'is', 0.4)]), { of: 2, seen: 1, percent: 50 });
  assert.deepEqual(score([]), { of: 0, seen: 0, percent: 0 });
});

test('a longer wrong guess is the better story, and there may be none', () => {
  const words = [hit('We'), miss('the', 'it', 0.99), hit('ate,'), miss('gravel.', 'pizza', 0.2), miss('today', 'tonight', 0.1)];
  assert.deepEqual(surprise(words), { after: 'We the ate', said: 'pizza', word: 'gravel', sure: 20 });
  assert.equal(surprise([hit('a'), miss('the', 'it', 0.9)])?.said, 'it');
  assert.equal(surprise([hit('a'), hit('b')]), null);
});

test('the same word in other pieces counts as seen', () => {
  assert.equal(settle(miss('Coffee.', 'coffee', 0.5)).seen, true);
  assert.equal(settle(miss('tea', 'coffee', 0.5)).seen, false);
});

test('a sentence is sent the way the floor reads it, and a link carries only a number', () => {
  assert.equal(tidy('  My cat\n  sings '), 'My cat sings');
  assert.equal(tidy('word '.repeat(90)).length <= MOST, true);
  assert.deepEqual(['?beat=58', '?beat=0', '?beat=100', '?beat=101', '?beat=x', '?beat=', ''].map(friendIn), [58, 0, 100, null, null, null, null]);
  assert.match(beside(20, 58), /can’t read/);
  assert.match(beside(58, 58), /draw/);
  assert.match(beside(90, 58), /easier time with you/);
});
