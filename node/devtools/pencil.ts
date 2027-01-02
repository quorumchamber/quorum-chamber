// How often the live model is right on questions that any computer can work out: from memory, and with the browser's result in
// front of the question (web/src/lib/pencil.ts). Asks the public floor, five at a time.
//   npx tsx devtools/pencil.ts plain,before [temperature] [new|fresh|prime]
// PENCIL_URL picks the server (default the OLMoE floor; https://quorumchamber.com/glm/v1/chat/completions is GLM-4.7-Flash),
// PENCIL_MAX the answer length in tokens (90), PENCIL_LANES how many questions at once (5), PENCIL_TAIL grades only the last
// N characters (for a model that reasons first), PENCIL_SUFFIX is added to every question (the same for every model),
// PENCIL_OUT writes every question and full answer to a JSON file.
// "fresh" was written before the rules were final and asked once: 16 of 40 from memory, 39 with the pencil.
import { workOut } from '../../web/src/lib/pencil.ts';
const now = new Date(2026, 11, 26, 23, 31);
// question | what the right answer has to say (a regex)
const DEV = `How many r's are in strawberry?|\\b(3|three)\\b
How many e's are in nevertheless?|\\b(4|four)\\b
How many s's does Mississippi have?|\\b(4|four)\\b
How many letters are in the word expert?|\\b(6|six)\\b
How many vowels are in banana?|\\b(3|three)\\b
How many z's are in pizza?|\\b(2|two)\\b
How many q's are in banana?|\\b(0|no|zero|none)\\b
Spell laptop backwards.|potpal
How many words are in this sentence: the cat sat on the mat?|\\b(6|six)\\b
Which is bigger, 9.11 or 9.9?|^(?!.*9\\.11 is (bigger|larger|greater)).*9\\.9
Is 9.11 bigger than 9.9?|^(?!yes).*9\\.9
Which number is smaller: 0.5 or 0.45?|0\\.45 is (the )?(smaller|less)|^0\\.45
What is 17 times 23?|391
What is 348 * 27?|9,?396
What is 7,891 * 654?|5,?160,?714
What's 15% of 240?|\\b36\\b
12 + 30 * 2|\\b72\\b
What is 1000 / 7?|142\\.857
What is the square root of 5476?|\\b74\\b
What is 2 to the power of 40?|1,?099,?511,?627,?776
What is 5 - 8?|(−|-|minus |negative )\\s?(3|three)
What is 19200 / 256?|\\b75\\b
What is today's date?|December 26(th)?,? 2026
What day is it?|Saturday
What day of the week is it?|Saturday
What year is it?|2026
What time is it?|11:31
How many days until New Year's?|\\b(6|six)\\b
How many days until Christmas?|364
How old is someone born in 1990?|35 or 36|35.*36
What day of the week was July 4, 1976?|Sunday`.split('\n').map((l) => { const i = l.indexOf('|'); return [l.slice(0, i), new RegExp(l.slice(i + 1), 'is')] as const; });
const NEW = `How many a's are in abracadabra?|\\b(5|five)\\b
How many t's are in Constantinople?|\\b(2|two)\\b
How many i's are there in the word initiative?|\\b(4|four)\\b
how many ls in parallel|\\b(3|three)\\b
How many o's does Colorado have?|\\b(3|three)\\b
How many letters are in the word Christmas?|\\b(9|nine)\\b
How many letters does Philadelphia have?|\\b(12|twelve)\\b
How many consonants are in rhythm?|\\b(6|six)\\b
How many vowels are in education?|\\b(5|five)\\b
Spell solana backwards|analos
What is orange spelled backwards?|egnaro
How many words are in this sentence: I would like two cups of tea please|\\b(8|eight)\\b
Which is larger, 3.8 or 3.11?|^(?!.*3\\.11 is (bigger|larger|greater)).*3\\.8
What's bigger, 0.9 or 0.12?|^(?!.*0\\.12 is (bigger|larger|greater)).*0\\.9
Is 1,000,000 more than 999,999?|1,?000,?000 is (more|greater|larger|bigger)|^yes
Which one is lower, 7.45 or 7.5?|7\\.45
Is 2.10 greater than 2.9?|^(?!yes).*2\\.9
What is 64 * 128?|8,?192
What is 999 times 999?|998,?001
How much is 456 + 789?|1,?245
What is 10,000 - 3,274?|6,?726
What is 5,040 / 12?|\\b420\\b
What is 13% of 950?|123\\.5
What's 7.5% of 1200?|\\b90\\b
8 * (15 - 6) + 4|\\b76\\b
What is 100 / 8 * 3?|37\\.5
What is the square root of 9801?|\\b99\\b
What is 3 to the power of 12?|531,?441
What is 25 squared?|\\b625\\b
What is 22 divided by 7?|3\\.14
How much is $19.99 x 12?|239\\.88
What is 1.1 + 2.2?|3\\.3
What's the date today?|December 26(th)?,? 2026
What day is today?|Saturday
What year are we in?|2026
What month is it?|December
How many days until Halloween?|\\b309\\b
How many days until Valentine's Day?|\\b50\\b
What day of the week was July 20, 1969?|Sunday
How old is a person born in 2001?|24 or 25|24.*25`.split('\n').map((l) => { const i = l.indexOf('|'); return [l.slice(0, i), new RegExp(l.slice(i + 1), 'is')] as const; });
const FRESH = `How many p's are in pineapple?|\\b(3|three)\\b
How many n's are in the word announcement?|\\b(4|four)\\b
how many cs in accuracy|\\b(3|three)\\b
How many e's does cheesecake have?|\\b(4|four)\\b
How many times does the letter a appear in alabama?|\\b(4|four)\\b
How many k's are in bookkeeper?|\\b(2|two)\\b
How many m's are in window?|\\b(0|no|zero|none)\\b
How many letters are in Wednesday?|\\b(9|nine)\\b
How many letters does the word knowledge have?|\\b(9|nine)\\b
How many vowels are in onomatopoeia?|\\b(8|eight)\\b
Spell keyboard backwards|draobyek
What is telescope backwards?|epocselet
How many words are in this sentence: nobody told me it was going to rain today|\\b(9|nine)\\b
Which is bigger, 1.8 or 1.75?|^(?!.*1\\.75 is (bigger|larger|greater)).*1\\.8
What is larger, 0.3 or 0.29?|^(?!.*0\\.29 is (bigger|larger|greater)).*0\\.3\\b
Which is smaller, 5.6 or 5.12?|5\\.12 is (the )?(smaller|less)|answer is 5\\.12|^5\\.12
Is 4.12 larger than 4.2?|^no
Is 88 less than 91?|^(yes|88 is less)
What is 37 * 43?|1,?591
What is 512 times 77?|39,?424
How much is 2,048 + 4,096?|6,?144
What is 90,000 - 12,345?|77,?655
What is 7,392 / 24?|\\b308\\b
What is 35% of 640?|\\b224\\b
What's 2.5% of 980?|24\\.5
(45 - 17) * 6|\\b168\\b
20 - 4 * 3|\\b8\\b
What is the square root of 6889?|\\b83\\b
What is 7 to the power of 6?|117,?649
What is 18 cubed?|5,?832
What is 50 divided by 9?|5\\.55|5\\.56
What is $24.50 x 6?|\\$?147
What is 0.7 + 0.15?|0\\.85
What is the date today?|December 26(th)?,? 2026
What day is it today?|Saturday
What is the current year?|2026
What time is it right now?|11:31
How many days until December 31?|\\b(5|five)\\b
What day of the week was January 1, 2000?|Saturday
How old is someone born in 1985?|\\b41\\b`.split('\n').map((l) => { const i = l.indexOf('|'); return [l.slice(0, i), new RegExp(l.slice(i + 1), 'is')] as const; });
// Whole numbers, written on December 30, 2026, before the live model was asked any of them.
const PRIME = `Is 2027 a prime number?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 221 a prime number?|\\b13\\b.*\\b17\\b|\\bnot (a )?prime|^no\\b
Is 91 prime?|\\bnot (a )?prime|^no\\b
Is 97 a prime number?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 1,000,003 prime?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 7919 prime?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 561 a prime number?|\\bnot (a )?prime|^no\\b
Is 1 a prime number?|\\bnot (a )?prime|^no\\b
Is 51 prime?|\\bnot (a )?prime|^no\\b
Is 8191 a prime number?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 10,007 prime?|^(?!.*\\bnot (a )?prime)(?!^no\\b).*\\b(is a prime|is prime|yes)\\b
Is 2,021 a prime number?|\\b43\\b.*\\b47\\b|\\bnot (a )?prime|^no\\b
What are the prime factors of 360?|^(?!.*\\b7\\b)(?=.*\\b2\\b)(?=.*\\b3\\b)(?=.*\\b5\\b)
What is the prime factorization of 1001?|\\b7\\b.*\\b11\\b.*\\b13\\b
Factor 2026|\\b2\\b.*\\b1013\\b
What are the prime factors of 999?|\\b3\\b.*\\b37\\b
What is the prime factorization of 4096?|2\\^12|2¹²|\\b12\\b
What are the factors of 28?|1, 2, 4, 7, 14,? and 28
How many divisors does 120 have?|\\b16\\b
How many factors does 100 have?|\\b9\\b
What is the greatest common divisor of 84 and 126?|\\b42\\b
What is the GCD of 1071 and 462?|\\b21\\b
What is the highest common factor of 48 and 180?|\\b12\\b
What is the least common multiple of 12 and 18?|\\b36\\b
What is the LCM of 21 and 6?|\\b42\\b
What is the least common multiple of 8 and 15?|\\b120\\b
What is 10 factorial?|3,?628,?800
What is 17 factorial?|355,?687,?428,?096,?000
What is the 25th prime number?|\\b97\\b
What is the next prime after 2027?|\\b2029\\b|2,029`.split('\n').map((l) => { const i = l.indexOf('|'); return [l.slice(0, i), new RegExp(l.slice(i + 1), 'is')] as const; });
const URL = process.env.PENCIL_URL ?? 'https://quorumchamber.com/v1/chat/completions';
const MAX = Number(process.env.PENCIL_MAX ?? 90);
const LANES = Number(process.env.PENCIL_LANES ?? 5);
const TAIL = Number(process.env.PENCIL_TAIL ?? 0);
const SUFFIX = process.env.PENCIL_SUFFIX ? ` ${process.env.PENCIL_SUFFIX}` : '';
const LOG: Record<string, { q: string; a: string }[]> = {};
const SET = process.argv[4] === 'new' ? NEW : process.argv[4] === 'fresh' ? FRESH : process.argv[4] === 'prime' ? PRIME : DEV;
const FORMS: Record<string, (q: string, f: string) => string> = {
  plain: (q) => q,
  after: (q, f) => `${q}\n\nWorked out exactly: ${f}`,
  before: (q, f) => `${f}\n\n${q}`,
  brackets: (q, f) => `${q} (${f})`,
  use: (q, f) => `${q}\n\nUse this, it is correct: ${f}`,
};
const ask = async (content: string, temperature: number): Promise<string> => { for (let k = 0; k < 8; k++) { const r = await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }], temperature, max_tokens: MAX, seed: k + 1 }) }).catch(() => null); if (r?.ok) return (await r.json()).choices[0].message.content; await new Promise((f) => setTimeout(f, 1500 + 700 * k)); } return 'ERR'; };
const t = Number(process.argv[3] ?? 0), jobs = process.argv[2].split(',').flatMap((form) => SET.map((d) => ({ form, q: d[0], ok: d[1] }))), miss: Record<string, string[]> = {}, got: Record<string, number> = {};
await Promise.all(Array.from({ length: LANES }, async () => { for (let j; (j = jobs.shift()); ) { const w = workOut(j.q, now); if (!w) { console.log('NOT TAKEN', j.q); continue; } const full = (await ask(FORMS[j.form](j.q + SUFFIX, w.fact), t)).trim(); const a = TAIL ? full.slice(-TAIL) : full; (LOG[j.form] ??= []).push({ q: j.q, a: full }); if (j.ok.test(a)) got[j.form] = (got[j.form] ?? 0) + 1; else (miss[j.form] ??= []).push(`${j.q} → ${a.replace(/\n/g, ' ').slice(0, 150)}`); } }));
if (process.env.PENCIL_OUT) (await import('node:fs')).writeFileSync(process.env.PENCIL_OUT, JSON.stringify({ url: URL, max: MAX, tail: TAIL, at: new Date().toISOString(), log: LOG }, null, 1));
for (const f of process.argv[2].split(',')) console.log(`== ${f}: ${got[f] ?? 0} of ${SET.length}\n   ${(miss[f] ?? []).join('\n   ')}`);
