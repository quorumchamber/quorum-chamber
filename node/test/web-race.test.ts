import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ASKED, FIRST, LAST, OLD, PARTS, ahead, oldAt, partsRead, secs } from '../../web/src/lib/race.ts';
import { aboutPage } from '../../web/src/lib/questions.ts';

test('the race is about the page the live demo offers, read whole and in order', () => {
  assert.equal(OLD.ask, aboutPage(readFileSync(new URL('../../web/public/carol.txt', import.meta.url), 'utf8')));
  assert.equal(PARTS.map((p) => p.text).join(''), OLD.ask);
  assert.ok(PARTS.every((p) => p.text.length > 60));
  assert.equal(PARTS.length, OLD.read.length);
  assert.equal(PARTS.at(-1)!.end, OLD.start.promptTokens);
  assert.deepEqual([partsRead(0), partsRead(OLD.start.reused), partsRead(PARTS[0].end), partsRead(OLD.start.promptTokens)], [0, 0, 1, PARTS.length]);
  assert.deepEqual(ASKED.messages!.map((m) => m.role), ['system', 'user']);
});

test('the recording plays as it was: read, then a first word, then the rest', () => {
  assert.deepEqual([secs(FIRST), secs(LAST)], ['22.5', '27.6']);
  assert.deepEqual(oldAt(0), { got: 0, said: '', clock: 0, over: false });
  assert.equal(oldAt(FIRST - 1).got, OLD.start.promptTokens);
  assert.equal(oldAt(FIRST - 1).said, '');
  assert.equal(oldAt(FIRST).said, 'Sc');
  const end = oldAt(LAST);
  assert.ok(end.over && end.clock === FIRST && end.said.startsWith('Scrooge is a miserly') && end.said.endsWith('towards others.'));
  let got = 0;
  for (let ms = 0; ms <= LAST; ms += 50) { const x = oldAt(ms); assert.ok(x.got >= got); got = x.got; }
});

test('the lead is the difference of the two numbers on the page', () => {
  assert.equal(ahead(4_404), 18.1);
  assert.equal(ahead(660), 21.8);
  assert.ok(ahead(30_000) < 0);
});
