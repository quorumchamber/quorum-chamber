import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withWork, workOut } from '../../web/src/lib/pencil.ts';

const NOW = new Date(2026, 11, 26, 23, 31), fact = (q: string) => workOut(q, NOW)?.fact ?? null;

test('letters are counted, whichever way it is asked', () => {
  for (const q of ["How many r's are in strawberry?", 'How many r’s are in strawberry?', 'how many rs in strawberry', 'How many times does the letter r appear in strawberry?', 'How many R\'s are in the word "strawberry"?', "how many r's does strawberry have"]) assert.deepEqual(workOut(q, NOW)?.show, { word: 'strawberry', at: [2, 7, 8], says: '3' }, q);
  assert.equal(fact("How many s's does Mississippi have?"), 'The word Mississippi is spelled M-i-s-s-i-s-s-i-p-p-i. It has 4 letters s: the 3rd, 4th, 6th and 7th.');
  assert.equal(fact("How many q's are in banana?"), 'The word banana is spelled b-a-n-a-n-a. It has 0 letters q.');
  assert.match(fact('How many letters are in the word quorum?')!, /It has 6 letters\.$/);
  assert.match(fact('How many consonants are in rhythm?')!, /6 consonants/);
  assert.equal(fact('Spell quorum backwards.'), 'quorum spelled backwards is murouq.');
  assert.equal(fact('How many words are in this sentence: the cat sat on the mat?'), 'The sentence has 6 words.');
});

test('sums come out exact', () => {
  const sums: [string, string][] = [['What is 348 * 27?', '348 × 27 = 9,396'], ["What's 15% of 240?", '15% of 240 = 36'], ['12 + 30 * 2', '12 + 30 × 2 = 72'], ['(12 + 30) * 2 = ?', '(12 + 30) × 2 = 84'], ['What is 0.1 + 0.2?', '0.1 + 0.2 = 0.3'], ['How much is $4.50 x 3?', '$4.50 × 3 = $13.50'],
    ['What is 2 to the power of 64?', '2^64 = 18,446,744,073,709,551,616'], ['what is the square root of 1764', '√1764 = 42'], ['What is the square root of 2?', '√2 is about 1.414214'], ['What is 10 / 3?', '10 ÷ 3 is about 3.333333'], ['What is 5 - 8?', '5 − 8 = −3'], ['What is 2 ^ 3 ^ 2?', '2^3^2 = 512'], ['19200 divided by 256', '19200 ÷ 256 = 75']];
  for (const [q, is] of sums) assert.equal(fact(q), `${is}. The answer is ${is.split(/ (?:=|is about) /).at(-1)}.`, q);
});

test('of two numbers, the right one is named first', () => {
  assert.equal(fact('Which is bigger, 9.11 or 9.9?'), '9.9 is bigger than 9.11, by 0.79.');
  assert.equal(fact('9.11 vs 9.9, which is larger?'), '9.9 is larger than 9.11, by 0.79.');
  assert.equal(fact('Is 9.11 bigger than 9.9?'), 'No, 9.11 is not bigger than 9.9. 9.11 is smaller than 9.9.');
  assert.equal(fact('Is 9.9 bigger than 9.11?'), 'Yes, 9.9 is bigger than 9.11.');
  assert.equal(fact('Which number is smaller: 0.5 or 0.45?'), 'The answer is 0.45. It is smaller than 0.5.');
  assert.equal(fact('Is 0.5 smaller than 0.45?'), 'No, 0.5 is not smaller than 0.45. 0.5 is bigger than 0.45.');
  assert.equal(fact('Which is bigger, 1.50 or 1.5?'), '1.50 and 1.5 are equal.');
});

test('the day comes from the clock', () => {
  for (const q of ["What is today's date?", 'What day is it?', 'what is the date today', 'What day is today?']) assert.equal(fact(q), 'Today is Saturday, December 26, 2026.', q);
  assert.equal(fact('What year is it?'), 'The current year is 2026.');
  assert.equal(fact('What time is it?'), 'The time is 11:31 PM.');
  assert.equal(fact('How many days until Christmas?'), 'Today is December 26, 2026. There are 364 days until Christmas, December 25, 2027.');
  assert.equal(fact("How many days until New Year's?"), "Today is December 26, 2026. There are 6 days until New Year's, January 1, 2027.");
  assert.equal(fact('How many days until February 30?'), null);
  assert.equal(fact('What day of the week was July 4, 1976?'), 'July 4, 1976 is a Sunday.');
  assert.equal(fact('How old is someone born in 1990?'), 'Someone born in 1990 turns 36 in 2026: 35 before their birthday, 36 after it.');
});

test('anything else goes to the model as it was typed', () => {
  for (const q of ['What is 9/11?', 'What is 24/7?', 'What is 7-11?', 'What is 50-50?', 'What is 2024-2025?', 'What is 5G?', 'What is GLM-5.2?', 'What is Web 3.0?', 'What is 3 in Roman numerals?', 'What year is it set in?', 'How many people are in the EU?', 'How many calories in banana?', 'How many letters are in the alphabet?', 'How many teams are in the NBA?', 'What is 0 / 0?', 'What is 9^9^9?', 'What is F(10)?',
    'If I buy 3 coffees at $4.50 each, how much is that?', 'Why do cats purr?', 'How many a’s?', 'What is the 5th of November?', 'How long until dinner?', 'Is Python 3.9 better than 3.11?', '', '7', '...', 'How many days are in a leap year?', 'What is one plus one?', 'Write 2 + 2 in Python']) assert.equal(workOut(q, NOW), null, q);
  assert.equal(withWork('Why?', null), 'Why?');
  assert.equal(withWork('12 squared', workOut('12 squared', NOW)), '12^2 = 144. The answer is 144.\n\n12 squared');
});

test('"it" is the word that was just counted', () => {
  const first = workOut("How many r's are in strawberry?", NOW)!;
  assert.match(workOut('And how many letters does it have?', NOW, first)!.fact, /^The word strawberry .* It has 10 letters\.$/);
  assert.match(workOut('how many vowels are in it?', NOW, first)!.fact, /2 vowels: a and e/);
  assert.match(workOut("How many b's are in it", NOW, first)!.fact, /1 letter b: the 6th/);
  assert.equal(workOut('Spell it backwards', NOW, first)!.fact, 'strawberry spelled backwards is yrrebwarts.');
  for (const q of ['And how many letters does it have?', 'Spell it backwards', 'how many vowels are in it?']) assert.equal(workOut(q, NOW), null, q);
});

test('nothing typed can keep it busy', () => {
  const t = performance.now();
  for (const q of ['('.repeat(470) + '1', '1+'.repeat(230) + '1', `how many a's in ${'a'.repeat(400)}`, `how many words in this sentence: ${'a '.repeat(200)}`, '9'.repeat(400) + ' * 9', '2^200^200', `how many ${'letters '.repeat(50)}in x`, `"${'’'.repeat(300)}`]) workOut(q, NOW);
  assert.ok(performance.now() - t < 200, `${performance.now() - t} ms`);
});
