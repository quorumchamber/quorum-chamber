// When the live page tells the floor to start reading what is in the box.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LONG_ENOUGH, worthTelling } from '../../web/src/lib/readEarly.ts';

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
