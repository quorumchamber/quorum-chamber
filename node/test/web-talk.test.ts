import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gbOf, likeOf, LONGEST, lookOf, LOOKS, sizeOf, TOKEN_BYTES, tokensAt, wordsOf } from '../../web/src/lib/talk.ts';

test('the notes GLM keeps on a chat, from the settings its authors published', () => {
  assert.equal(TOKEN_BYTES, 95_232);
  assert.equal(sizeOf(gbOf(LONGEST)), '100 GB');
  assert.equal(sizeOf(gbOf(1_000)), '95 MB');
  assert.equal(sizeOf(gbOf(32_768)), '3.1 GB');
});

test('for a new word it goes back to 2,048 tokens, whatever the chat has grown to', () => {
  assert.equal(LOOKS, 2_048);
  assert.equal(lookOf(2_048), null);
  assert.equal(lookOf(4_096), '50%');
  assert.equal(lookOf(tokensAt(70)), '1.6%');
  assert.equal(lookOf(LONGEST), '0.2%');
  assert.equal(wordsOf(LOOKS), 1_500);
});

test('the slider goes from a question to the longest chat, always longer', () => {
  assert.equal(tokensAt(0), 1_000);
  assert.equal(tokensAt(100), LONGEST);
  for (let i = 1; i <= 100; i++) assert.ok(tokensAt(i) > tokensAt(i - 1));
  assert.equal(likeOf(tokensAt(0)), 'A question and its answer');
  assert.equal(likeOf(tokensAt(70)), 'A novel');
  assert.equal(likeOf(LONGEST), 'All it can read at once');
  assert.equal(likeOf(tokensAt(99)), 'A shelf of novels');
  assert.equal(wordsOf(1_000), 750);
  assert.equal(wordsOf(LONGEST), 790_000);
});
