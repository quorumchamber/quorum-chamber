// "Which seat are you?": the seat a line calls far more than usual.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const web = new URL('../../web/src/', import.meta.url);
const { MOST, SEATS, friendOf, pick, question, seatsOf, together, unpack, whole } = (await import(new URL('lib/which.ts', web).href)) as typeof import('../../web/src/lib/which.js');
const kept = JSON.parse(readFileSync(new URL('data/which.json', web), 'utf8')) as { lines: number; words: number; usual: string };

test('the seat is the one its number of words is hardest to explain', () => {
  const usual = new Float32Array(SEATS).fill(0.1);
  usual[7] = 0.9;
  const words = Array.from({ length: 10 }, (_, i) => [7, ...(i < 6 ? [500] : []), ...(i < 3 ? [20] : [])]);
  assert.deepEqual(pick(words, usual), { seat: 500, words: 6, of: 10, usual: usual[500] }, 'not 7, which is on every word but always is');
  assert.deepEqual(pick(words, usual), pick([...words].reverse(), usual), 'the order of the words does not matter');
  assert.equal(pick([], usual), null);
  assert.equal(pick([[7], []], new Float32Array(SEATS).fill(1)), null, 'nothing stands out');
});

test('a seat never called before counts as one word in a hundred, not as a miracle', () => {
  const usual = new Float32Array(SEATS).fill(0.1), words = Array.from({ length: 12 }, (_, i) => [...(i < 1 ? [3] : []), ...(i < 9 ? [4] : [])]);
  usual[3] = 0;
  assert.equal(pick(words, usual)!.seat, 4);
});

test('what was measured covers every seat, eight in each of the sixteen layers for a word', () => {
  const usual = unpack(kept.usual);
  assert.equal(usual.length, SEATS);
  assert.equal(kept.lines, 100);
  const calls = usual.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(calls - 128) < 2.5, `${calls} calls a word`);
  assert.deepEqual(seatsOf([[0, 63], [1]]), [0, 63, 65]);
});

test('a line is asked the same way however it was typed, and fits the box', () => {
  assert.deepEqual(question('  I fix\n old  bikes '), question('I fix old bikes'));
  assert.deepEqual(question('I\u2019m a nurse.'), question("I'm a nurse"), 'a phone\u2019s apostrophe and a full stop change nothing');
  assert.equal(question('wait...')[1].content, 'wait...');
  assert.ok(MOST >= 100);
});

test('an answer that ran out of room ends at its last whole sentence', () => {
  assert.equal(whole(' You must be very caring. '), 'You must be very caring.');
  assert.equal(whole('That is a noble profession. It says you have a deep'), 'That is a noble profession.');
  assert.equal(whole('You are the kind of person who'), 'You are the kind of person who…');
  assert.equal(whole('Party time! 🎉'), 'Party time! 🎉');
  assert.equal(whole(''), '');
});

test('a friend\u2019s link carries a seat number and nothing else is taken from it', () => {
  assert.equal(friendOf('?friend=926'), 926);
  assert.equal(friendOf('?friend=0'), 0);
  for (const q of ['', '?friend=', '?friend=1024', '?friend=-1', '?friend=1e2', '?friend=9.5', '?friend=<b>', '?seat=4']) assert.equal(friendOf(q), null, q);
});

test('two friends are told the truth about what they share', () => {
  const calls = new Array<number>(SEATS).fill(0);
  calls[926] = 12; calls[418] = 3;
  assert.match(together(926, { seat: 926, of: 13 }, calls), /seat 926 too.*1,024 experts.*same one/);
  assert.equal(together(418, { seat: 926, of: 13 }, calls), 'Your friend is seat 418. That one worked on 3 of your 13 tokens as well.');
  assert.equal(together(1011, { seat: 926, of: 13 }, calls), 'Your friend is seat 1,011. Your answer never called that one.');
});
