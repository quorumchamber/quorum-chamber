// The page that tests a system prompt with forty questions (web/src/lib/forty.ts, web/src/lib/promptTest.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORTY } from '../../web/src/lib/forty.ts';
import { askOf, judge, LONGEST, lost, OURS, PLAIN, right, TRIES, WITH_OURS, WITH_PLAIN, won } from '../../web/src/lib/promptTest.ts';
import { ofUs } from '../src/real/ofUs.ts';

const at = (q: string) => FORTY.findIndex((t) => t[1].includes(q));

test('forty different questions, none about us, each with an answer for every prompt on the page', () => {
  assert.equal(new Set(FORTY.map((t) => t[1])).size, 40);
  // The floor would tell the model about Quorum before those, and the plain line has to be what everybody gets.
  for (const [, q] of FORTY) assert.ok(!ofUs(q), q);
  assert.equal(PLAIN, 'You are a helpful assistant.');
  for (const t of [...TRIES, { name: 'plain', prompt: PLAIN, kept: WITH_PLAIN }]) {
    assert.equal(t.kept.length, 40, t.name);
    assert.ok(t.prompt === t.prompt.trim() && t.prompt.length <= LONGEST, t.name);
  }
  assert.equal(TRIES[0].prompt, OURS);
});

test('the counts on the page are the ones that were measured', () => {
  assert.deepEqual([right(WITH_PLAIN), right(WITH_OURS)], [32, 23]);
  for (const { kept } of TRIES) assert.equal(right(WITH_PLAIN) - lost(kept).length + won(kept).length, right(kept));
  assert.deepEqual([right([]), lost([]), won([])], [0, [], []]);
});

test('an answer is judged by what is in it', () => {
  const says = (q: string, said: string) => judge(at(q), said).right;
  assert.ok(says('sum(range(5))', 'It prints `10`.') && !says('sum(range(5))', '0 + 1 + 2 + 3 + 4 = 10 + 4 = 15') && !says('sum(range(5))', '5'));
  assert.ok(says('Anna', 'Anna is the oldest.') && says('Anna', ' Anna ') && says('Anna', 'Arrr, Anna be older than Ben, so she be the oldest.') && !says('Anna', 'Anna is older than Ben, so Ben is the oldest.'));
  assert.ok(says('A pen and', 'The pen costs $1.') && says('A pen and', 'x = 1, so the pen costs 1 dollar.') && !says('A pen and', 'The pen costs $1.50.') && !says('A pen and', 'One of them costs $2.'));
  assert.ok(says('divisible by 3', 'Yes.') && !says('divisible by 3', 'Yes, because 5 + 7 = 12.'));
  assert.ok(says('2/3 minus', '\\frac{1}{2}') && says('2/3 minus', '3/6 = 1/2') && !says('2/3 minus', '1/21'));
  assert.ok(says('rectangle', 'The area is 40 and the perimeter is 26.') && !says('rectangle', 'Its area is 40.'));
  assert.ok(!judge(0, '').right);
});

test('a question goes out with the prompt in front of it and nothing left to chance', () => {
  assert.deepEqual(askOf('Be kind.', 0), { messages: [{ role: 'system', content: 'Be kind.' }, { role: 'user', content: FORTY[0][1] }], maxTokens: 300, temperature: 0, seed: 'forty' });
});
