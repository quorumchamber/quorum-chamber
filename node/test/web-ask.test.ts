import assert from 'node:assert/strict';
import { test } from 'node:test';

const lib = '../../web/src/lib';

test('a question left on one page is taken once on the next', async () => {
  const { leaveAsk, takeAsk } = await import(`${lib}/ask`);
  leaveAsk('What is Solana?');
  assert.equal(takeAsk(), 'What is Solana?');
  assert.equal(takeAsk(), '');
});

test('the ready-made questions are short enough to tap and to send', async () => {
  const { STARTERS } = await import(`${lib}/questions`);
  assert.equal(new Set(STARTERS.map((s: { q: string }) => s.q)).size, STARTERS.length);
  for (const s of STARTERS) {
    assert.ok(s.label.length <= 28, s.label);
    assert.ok(s.q.length > 0 && s.q.length <= 1200);
  }
});
