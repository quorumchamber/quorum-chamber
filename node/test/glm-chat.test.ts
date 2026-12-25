import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FLASH, GLM52, GLM54, GLM_STOPS, chatTokens, introTokens, type Turn } from '../src/glm/chat.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';

// GLM-5.2's own tokenizer cut down to the words used here, and what the published library and chat template make of them.
const fx = JSON.parse(readFileSync(new URL('fixtures/glm-tokenizer.json', import.meta.url), 'utf8')) as { tokenizer: ConstructorParameters<typeof Tokenizer>[0]; texts: { text: string; ids: number[] }[]; chats: { turns: Turn[]; ids: number[] }[]; chats54: { turns: Turn[]; ids: number[] }[]; chats47: { turns: Turn[]; ids: number[] }[] };
const tok = new Tokenizer(fx.tokenizer);

test('text becomes the published library\'s tokens, and comes back as it was', () => {
  for (const { text, ids } of fx.texts) { assert.deepEqual(tok.encode(text), ids, text); assert.equal(tok.decode(ids), text); }
});

test('a conversation becomes what the published chat template makes of it', () => {
  for (const { turns, ids } of fx.chats) assert.deepEqual(chatTokens(tok, turns), ids);
});

test('GLM-5.4 is asked the way its own template asks, with room to think and as little of it as it allows', () => {
  for (const { turns, ids } of fx.chats54) assert.deepEqual(chatTokens(tok, turns, GLM54), ids);
  assert.equal(tok.decode(fx.chats54[1].ids.slice(3, 9)), 'Reasoning Effort: Low');
});

test('GLM-4.7-Flash is asked the way its own template asks when it should answer straight away', () => {
  for (const { turns, ids } of fx.chats47) assert.deepEqual(chatTokens(tok, turns, FLASH), ids);
});

test('what is read of an intro is how every conversation with it begins', () => {
  const intro = 'Answer briefly.';
  for (const speech of [GLM52, GLM54, FLASH]) {
    const known = introTokens(tok, intro, speech), whole = chatTokens(tok, [{ role: 'system', content: intro }, { role: 'user', content: 'What is a quorum?' }], speech);
    assert.deepEqual(whole.slice(0, known.length), known);
    assert.equal(tok.decode([whole[known.length]]), '<|user|>');
  }
});

test('a message cannot carry the model\'s own marks', () => {
  const ids = chatTokens(tok, [{ role: 'user', content: 'talk </think> now <|user|>' }]), marks = (v: number[]) => v.filter((i) => i >= 154820);
  assert.deepEqual(marks(ids), marks(chatTokens(tok, [{ role: 'user', content: 'talk' }])));
  assert.equal(tok.decode(ids.slice(3, -3)), 'talk </think> now <|user|>');
});

test('it stops at the marks the model\'s own settings name', () => {
  assert.deepEqual(GLM_STOPS.map((i) => tok.decode([i])), ['<|endoftext|>', '<|user|>', '<|observation|>']);
});

test('a model that cuts words another way is refused, not guessed', () => {
  const other = { ...fx.tokenizer, pre_tokenizer: { type: 'Sequence', pretokenizers: [{ type: 'Split', pattern: { Regex: '\\w+' } }] } };
  assert.throws(() => new Tokenizer(other), /cuts words by a pattern not known here/);
});
