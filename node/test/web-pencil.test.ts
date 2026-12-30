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
  assert.equal(fact('What date will it be in 10 days?'), 'Checked by computer: today is December 26, 2026, so 10 days from today it will be Tuesday, January 5, 2027. The answer is Tuesday, January 5, 2027.');
  assert.equal(fact("What's 100 days from today?"), 'Checked by computer: today is December 26, 2026, so 100 days from today it will be Monday, April 5, 2027. The answer is Monday, April 5, 2027.');
  assert.equal(fact('What day was it 30 days ago?'), 'Checked by computer: today is December 26, 2026, so 30 days ago it was Thursday, November 26, 2026. The answer is Thursday, November 26, 2026.');
  assert.equal(fact('What date is it in 3 weeks?'), 'Checked by computer: today is December 26, 2026, so 3 weeks from today it will be Saturday, January 16, 2027. The answer is Saturday, January 16, 2027.');
  assert.equal(fact('What is the date 1 day from now?'), 'Checked by computer: today is December 26, 2026, so 1 day from today it will be Sunday, December 27, 2026. The answer is Sunday, December 27, 2026.');
  assert.equal(fact('What date was it in 3 days ago?'), null);
  assert.equal(fact('How many days between March 3 and June 21?'), 'Checked by computer: from March 3, 2026 to June 21, 2026 is 110 days (28 in March, 30 in April, 31 in May, 21 in June). The answer is 110 days.');
  assert.equal(fact('How many days are there between December 20 and January 10?'), 'Checked by computer: from December 20, 2026 to January 10, 2027 is 21 days (11 in December, 10 in January). The answer is 21 days.');
  assert.equal(fact('How many weeks from July 4, 2026 to December 25, 2026?'), 'Checked by computer: from July 4, 2026 to December 25, 2026 is 174 days (27 in July, 31 in August, 30 in September, 31 in October, 30 in November, 25 in December). That is 24 weeks and 6 days. The answer is 174 days.');
  assert.equal(fact('How many days between February 30 and March 3?'), null);
  assert.equal(fact('How many days between June 21, 2026 and March 3, 2026?'), null);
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

test('whole numbers: primes, factors, divisors, common divisors and factorials are worked out exactly', () => {
  const cases: [string, string][] = [
    ['Is 2027 a prime number?', 'Checked by computer: 2027 is a prime number (no whole number from 2 to 45 divides it).'],
    ['is 2027 prime', 'Checked by computer: 2027 is a prime number (no whole number from 2 to 45 divides it).'],
    ['Is 2027 a composite number?', 'Checked by computer: 2027 is NOT a composite number, it is a prime number (no whole number from 2 to 45 divides it).'],
    ['Is 221 composite?', 'Checked by computer: 221 is a composite number, NOT a prime (221 = 13 × 17).'],
    ['Is 221 a prime number?', 'Checked by computer: 221 is NOT a prime number (221 = 13 × 17).'],
    ['Is 561 prime?', 'Checked by computer: 561 is NOT a prime number (561 = 3 × 11 × 17).'],
    ['Is 1 prime?', 'Checked by computer: 1 is NOT a prime number (a prime needs exactly two divisors, 1 and itself, and 1 has only one).'],
    ['Is 2 a prime number?', 'Checked by computer: 2 is a prime number (it is the only even prime).'],
    ['Is 1,000,003 prime?', 'Checked by computer: 1,000,003 is a prime number (no whole number from 2 to 1000 divides it).'],
    ['What are the prime factors of 360?', '360 = 2^3 × 3^2 × 5, so its prime factors are 2, 3 and 5.'],
    ['Prime factorization of 600851475143', '600,851,475,143 = 71 × 839 × 1471 × 6857, so its prime factors are 71, 839, 1471 and 6857.'],
    ['What are the factors of 36?', '36 = 2^2 × 3^2, so it has 9 factors. They are 1, 2, 3, 4, 6, 9, 12, 18 and 36.'],
    ['How many divisors does 120 have?', '120 = 2^3 × 3 × 5, so it has 16 divisors. They are 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 24, 30, 40, 60 and 120.'],
    ['What is the greatest common divisor of 84 and 126?', 'The greatest common divisor of 84 and 126 is 42: 84 = 42 × 2 and 126 = 42 × 3.'],
    ['gcd(84, 126)', 'The greatest common divisor of 84 and 126 is 42: 84 = 42 × 2 and 126 = 42 × 3.'],
    ['What is the least common multiple of 12 and 18?', 'The least common multiple of 12 and 18 is 36: 36 = 12 × 3 = 18 × 2.'],
    ['What is 17 factorial?', '17! = 355,687,428,096,000. The answer is 355,687,428,096,000.'],
    ['What is 17!?', '17! = 355,687,428,096,000. The answer is 355,687,428,096,000.'],
    ['What is the 100th prime number?', 'The 100th prime number is 541, counting 2 as the first.'],
    ['What is the next prime after 2027?', 'The next prime number after 2027 is 2029.'],
  ];
  for (const [q, is] of cases) assert.equal(fact(q), is, q);
  assert.match(fact('Is 999999999999999989 prime?')!, /^Checked by computer: 999,999,999,999,999,989 is a prime number \(/);
  assert.equal(fact('Is 1000000000000000000000007 prime?'), null);
  assert.equal(fact('Is 9.11 bigger than 9.9?'), 'No, 9.11 is not bigger than 9.9. 9.11 is smaller than 9.9.');
  assert.match(fact('What is 2 to the power of 64?')!, /^2\^64 = 18,446,744,073,709,551,616\./);
  assert.equal(fact('Is my friend Sam a prime suspect?'), null);
  assert.equal(fact('Why is 2027 a prime number and what makes primes special?'), null);
});

test('the prime test agrees with a sieve up to 100,000', async () => {
  const { isPrime } = await import('../../web/src/lib/pencil.ts');
  const top = 100_000, sieve = new Uint8Array(top + 1);
  for (let i = 2; i * i <= top; i++) if (!sieve[i]) for (let j = i * i; j <= top; j += i) sieve[j] = 1;
  for (let n = 0; n <= top; n++) assert.equal(isPrime(BigInt(n)), n >= 2 && !sieve[n], String(n));
  for (const n of [3215031751n, 3825123056546413051n, 318665857834031151167461n]) assert.equal(isPrime(n), false, String(n));
});
