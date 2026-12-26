// When the live page tells the floor to start reading what is in the box.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LONG_ENOUGH, newId, tooLong, worthTelling } from '../../web/src/lib/readEarly.ts';
import { EARLY_ID } from '../src/real/early.ts';

const page = 'a word and another. '.repeat(20);
test('a long text is read early, a short one is not, and small additions wait', () => {
  assert.ok(page.length > LONG_ENOUGH);
  assert.equal(worthTelling('', 'What is a quorum?'), false);
  assert.equal(worthTelling('', page), true);
  assert.equal(worthTelling('', ' '.repeat(500)), false);
  assert.equal(worthTelling(page, `${page}What is`), false, 'it waits for more');
  assert.equal(worthTelling(page, `${page}What is this about, and who wrote it, and when was that?!`.padEnd(page.length + 60, '.')), true);
  assert.equal(worthTelling(page, page.replace('word', 'name')), true, 'the start is another one now');
  assert.equal(worthTelling(page, page.slice(0, 320)), true);
});

test('a text the model has no room for is counted for its writer, and other trouble is kept from them', () => {
  assert.equal(tooLong('your message is 5120 tokens long, counting the few lines that go in front of it; keep it under 3400'),
    'That is 5,120 tokens with the few lines that go in front of it. The model reads 3,400 at a time, about five pages.');
  assert.equal(tooLong('the chamber is loading: tokenizer'), '');
});

test('the page gives its reading and its early answers names the floor takes', () => { for (let i = 0; i < 200; i++) assert.match(newId(), EARLY_ID); });
