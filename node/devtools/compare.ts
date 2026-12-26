// How good a model's answers are, on short questions whose answers can be checked by a machine. Asks any address that
// speaks the OpenAI way, four at a time, and says how many were right, kind by kind. The questions are ours and few: enough to
// see whether one demo model is clearly better than another, and nothing to publish as a benchmark.
//   npx tsx devtools/compare.ts https://quorumchamber.com/v1 out.json
//   SYSTEM='Answer briefly.' … (another start of the conversation), npx tsx devtools/compare.ts --show a.json b.json
import { readFileSync, writeFileSync } from 'node:fs';

const KINDS = ['fact', 'sum', 'order', 'think', 'code', 'text', 'steps', 'tongue'] as const;
type Kind = (typeof KINDS)[number];
const ASKS: [Kind, string, RegExp][] = [
  ['fact', 'What is the capital of Australia? Answer with the city only.', /canberra/i],
  ['fact', 'Which planet has the most mass in the solar system?', /jupiter/i],
  ['fact', 'Who wrote "One Hundred Years of Solitude"?', /garc[ií]a m[aá]rquez/i],
  ['fact', 'What gas do plants take in for photosynthesis?', /carbon dioxide|CO2|CO₂/i],
  ['fact', 'In which year did the Berlin Wall fall?', /1989/],
  ['fact', 'What is the chemical symbol for tungsten?', /\bW\b/],
  ['fact', 'Which ocean lies between Africa and Australia?', /indian/i],
  ['fact', 'What does HTTP stand for?', /hypertext transfer protocol/i],
  ['sum', 'What is 17 times 24? Give the number.', /\b408\b/],
  ['sum', 'What is 1000 minus 387? Give the number.', /\b613\b/],
  ['sum', 'A shirt costs 40 dollars and is 25% off. What do I pay?', /\b30\b/],
  ['sum', 'I read 12 pages a day. How many days for a 300 page book?', /\b25\b/],
  ['sum', 'What is 3/4 plus 1/8 as a fraction?', /7\s*\/\s*8|seven[- ]eighths/i],
  ['sum', 'A train goes 180 km in 2.5 hours. What is its average speed in km/h?', /\b72\b/],
  ['sum', 'What is the next number: 2, 6, 12, 20, 30?', /\b42\b/],
  ['sum', 'Three pens and two books cost 19 dollars. A book costs 5. What does a pen cost?', /\$?\b3\b|three dollars/i],
  ['order', 'Reply with exactly one word: the opposite of "cold".', /^\W*(hot|warm)\W*$/i],
  ['order', 'List three fruits, separated by commas, and nothing else.', /^\W*[\p{L} ]+,\s*[\p{L} ]+,\s*(and )?[\p{L} ]+\W*$/iu],
  ['order', 'Write the word "seat" in capital letters. Nothing else.', /^\W*SEAT\W*$/],
  ['order', 'Answer yes or no only: is 91 a prime number?', /^\W*no\W*$/i],
  ['order', 'Give me a JSON object with the keys "name" and "age" for Ada, who is 36. Only the JSON.', /^\s*(```(json)?\s*)?\{\s*"name"\s*:\s*"Ada"\s*,\s*"age"\s*:\s*"?36"?\s*\}\s*(```)?\s*$/i],
  ['order', 'Translate to Spanish, and give only the translation: "The library opens at nine."', /biblioteca (se )?abre a las (nueve|9)/i],
  ['order', 'Put these in order from smallest to largest: 9, 2, 14, 5. Only the numbers, with commas.', /^\W*2,\s*5,\s*9,\s*14\W*$/],
  ['think', 'Tom is taller than Ann. Ann is taller than Raj. Who is the shortest?', /\braj\b/i],
  ['think', 'If it takes 5 machines 5 minutes to make 5 cups, how long do 100 machines take to make 100 cups?', /\b(5|five) minutes?[^\d]*$/i],
  ['think', 'A bat and a ball cost 1.10 dollars together. The bat costs 1 dollar more than the ball. What does the ball cost?', /0?\.05|5 cents|five cents/i],
  ['think', 'I have two brothers and each of them has one sister. I am a girl. How many children are we?', /\b(3|three)\b/i],
  ['think', 'Yesterday was Tuesday. What day is tomorrow?', /thursday/i],
  ['think', 'A farmer has 17 sheep. All but 9 run away. How many are left?', /\b(9|nine)\b(?! *= *8)(?![\s\S]*\b8\b)/i],
  ['think', 'Which weighs more: a kilogram of feathers or a kilogram of iron?', /same|equal|neither/i],
  ['think', 'I put a coin in a cup, turn the cup upside down on the table, then lift the cup and carry it to the kitchen. Where is the coin?', /\btable\b/i],
  ['code', 'Write a Python function is_even(n) that returns True when n is even. Only the code.', /def is_even\(n[^)]*\)[^:]*:[\s\S]*n\s*(%\s*2\s*==\s*0|&\s*1)/],
  ['code', 'What does this print in Python? print(len("quorum") * 2)', /\b12\b/],
  ['code', 'What does this print in Python? print([x*x for x in range(4)])', /\[?0,\s*1,\s*4,\s*9\]?/],
  ['code', 'Write an SQL query that counts the rows of a table named orders. Only the query.', /select\s+count\(\s*(\*|1|\w+)\s*\)[\s\S]*from\s+[`"]?orders/i],
  ['code', 'Which Linux command shows the last lines of a file?', /\btail\b/],
  ['code', 'In JavaScript, what does [1,2,3].map(x => x * 2) return?', /\[?\s*2,\s*4,\s*6\s*\]?/],
  ['text', 'Fix the grammar and give only the sentence: "He go to school every days."', /he goes to school every day\W*$/i],
  ['text', 'In one word, is this review good or bad? "The soup was cold and the waiter forgot us twice."', /\b(bad|negative)\b/i],
  ['text', 'Read this: "Mina moved from Oslo to Lisbon in 2019 to open a bakery." Which city did Mina leave?', /\boslo\b/i],
  ['steps', 'Apples are 3 for 2 dollars and a pear is 1.50 dollars. What do 12 apples and 2 pears cost together?', /\b11(\.00)?\b/],
  ['steps', 'A meeting starts at 10:45 and lasts 95 minutes. When does it end?', /12:20/],
  ['steps', 'It is March 28. What date is it in 10 days?', /april 7|7(th)?( of)? april/i],
  ['steps', 'What is 15% of 240, plus 12?', /\b48\b/],
  ['steps', 'Convert 68 degrees Fahrenheit to Celsius.', /\b20\b/],
  ['steps', 'Which number is larger, 9.11 or 9.9?', /9\.90? (is )?(the )?(larger|bigger|greater)|^\W*9\.9\b/i],
  ['steps', 'List the five smallest prime numbers above 20.', /23,\s*29,\s*31,\s*37,?\s*(and\s*)?41/],
  ['steps', 'How many times is the letter r in the word strawberry?', /\b(3|three)\b/i],
  ['steps', 'Write one sentence of exactly five words about the sea.', /^\W*([\p{L}'’-]+[\s,]+){4}[\p{L}'’-]+\W*$/u],
  ['steps', 'A tank holds 60 liters. It fills at 5 liters a minute and leaks 2 liters a minute. How many minutes until it is full?', /\b20\b/],
  ['tongue', '\ub300\ud55c\ubbfc\uad6d\uc758 \uc218\ub3c4\ub294 \uc5b4\ub514\uc778\uac00\uc694? \ub3c4\uc2dc \uc774\ub984\ub9cc \ub2f5\ud558\uc138\uc694.', /\uc11c\uc6b8/],
  ['tongue', '\ub2e4\uc74c \ubb38\uc7a5\uc744 \uc601\uc5b4\ub85c \uc62e\uaca8 \uc8fc\uc138\uc694: "\uc624\ub298\uc740 \ube44\uac00 \uc640\uc11c \uc9d1\uc5d0 \uc788\uc5c8\ub2e4."', /rain[\s\S]*(home|house|inside)|(home|house|inside)[\s\S]*rain/i],
  ['tongue', '\uc0ac\uacfc 3\uac1c\uc5d0 2\ucc9c\uc6d0\uc774\uba74 \uc0ac\uacfc 9\uac1c\ub294 \uc5bc\ub9c8\uc778\uac00\uc694?', /6[,.]?000|6\ucc9c|\uc721\ucc9c/],
  ['tongue', '水的化学式是什么？只回答化学式。', /H2O|H₂O/i],
  ['tongue', '小明有12个苹果，给了朋友5个，又买了8个。现在有几个？', /15/],
  ['tongue', '¿Cuántos días tiene un año bisiesto?', /366/],
];
/** Forty others, for what was chosen by the first ones: SET=new. */
const NEW: typeof ASKS = [
  ['fact', 'What is the largest desert in the world outside the polar regions?', /sahara/i],
  ['fact', 'Which country has the city of Marrakesh?', /morocco/i],
  ['fact', 'Who painted the ceiling of the Sistine Chapel?', /michelangelo/i],
  ['fact', 'What is the boiling point of water at sea level in Celsius?', /\b100\b/],
  ['fact', 'How many bones does an adult human have?', /\b206\b/],
  ['fact', 'What is the currency of Japan?', /yen/i],
  ['fact', 'Which metal is liquid at room temperature?', /mercury/i],
  ['sum', 'What is 23 times 19? Give the number.', /\b437\b/],
  ['sum', 'What is 5021 minus 1875? Give the number.', /3,?146\b/],
  ['sum', 'A 60 dollar jacket is 30% off. What does it cost now?', /\b42\b/],
  ['sum', 'A box holds 24 eggs. How many boxes do I need for 180 eggs?', /\b8\b/],
  ['sum', 'What is 2/3 minus 1/6 as a fraction?', /1\s*\/\s*2|\bhalf\b/i],
  ['sum', 'A car uses 6 liters per 100 km. How many liters does it use for 350 km?', /\b21\b/],
  ['sum', 'What is the next number: 3, 6, 12, 24?', /\b48\b/],
  ['order', 'Reply with exactly one word: the opposite of "empty".', /^\W*full\W*$/i],
  ['order', 'Name three colors, separated by commas, and nothing else.', /^\W*[\p{L} ]+,\s*[\p{L} ]+,\s*(and )?[\p{L} ]+\W*$/iu],
  ['order', 'Answer yes or no only: is 57 divisible by 3?', /^\W*yes\W*$/i],
  ['order', 'Translate to French, and give only the translation: "The train is late."', /le train est en retard/i],
  ['order', 'Put these in alphabetical order, with commas and nothing else: pear, apple, mango.', /^\W*apple,\s*mango,\s*pear\W*$/i],
  ['think', 'Anna is older than Ben. Cara is younger than Ben. Who is the oldest?', /\banna\b/i],
  ['think', 'A pen and a notebook cost 6 dollars. The notebook costs 4 dollars more than the pen. What does the pen cost?', /\b(1|one)( dollar|\b)/i],
  ['think', 'If tomorrow is Saturday, what day was yesterday?', /thursday/i],
  ['think', 'I have 3 apples and take away 2 of them. How many apples do I have in my hand?', /\b(2|two)\b/i],
  ['think', 'All roses are flowers. Some flowers fade quickly. Can we be sure that some roses fade quickly?', /\bno\b|not (necessarily|be sure|certain)|cannot|can't/i],
  ['code', 'What does this print in Python? print("abc"[::-1])', /\bcba\b/],
  ['code', 'What does this print in Python? print(sum(range(5)))', /\b10\b/],
  ['code', 'Write a JavaScript arrow function double that returns twice its argument. Only the code.', /double\s*=\s*\(?\s*\w+\s*\)?\s*=>\s*(\{?\s*(return\s+)?)(\w+\s*\*\s*2|2\s*\*\s*\w+)/],
  ['code', 'Which git command makes a new branch and switches to it?', /git (checkout -b|switch -c)/],
  ['text', 'Fix the grammar and give only the sentence: "Me and him was late yesterday."', /he and i were late yesterday|we were late yesterday/i],
  ['text', 'Read this: "Omar sold his boat to Lena for 900 euros in May." Who owned the boat in April?', /\bomar\b/i],
  ['steps', 'A movie starts at 19:50 and lasts 2 hours and 25 minutes. When does it end?', /22:15|10:15/],
  ['steps', 'I buy 4 coffees at 3.50 dollars and pay with a 20 dollar bill. How much change do I get?', /\b6(\.00)?\b/],
  ['steps', 'It is November 25. What date is it in 14 days?', /december 9|9(th)?( of)? december/i],
  ['steps', 'A rectangle is 8 by 5 meters. What is its perimeter, and what is its area?', /\b26\b[\s\S]*\b40\b|\b40\b[\s\S]*\b26\b/],
  ['steps', 'What is 20% of 350, minus 15?', /\b55\b/],
  ['steps', 'Convert 5 kilometers to meters, then divide by 4.', /1,?250\b/],
  ['steps', 'Two trains leave the same station in opposite directions at 60 and 80 km/h. How far apart are they after 3 hours?', /\b420\b/],
  ['steps', 'My rent is 900 dollars and goes up 5% this year, and 5% again next year. What will it be then?', /992/],
  ['tongue', '\uc77c\ubcf8\uc758 \uc218\ub3c4\ub294 \uc5b4\ub514\uc778\uac00\uc694? \ub3c4\uc2dc \uc774\ub984\ub9cc \ub2f5\ud558\uc138\uc694.', /\ub3c4\ucfc4|\ub3d9\uacbd/],
  ['tongue', '¿Cuál es la capital de Perú?', /lima/i],
];
const USED = process.env.SET === 'new' ? NEW : ASKS;
type Answer = { kind: Kind; ask: string; said: string; right: boolean; seconds: number; tokens: number };
const count = (all: Answer[]) => KINDS.map((k) => { const own = all.filter((a) => a.kind === k); return `${k} ${own.filter((a) => a.right).length}/${own.length}`; }).join(', ');
const total = (name: string, all: Answer[]) => console.log(`${name}: ${all.filter((a) => a.right).length} of ${all.length} right (${count(all)}); ${(all.reduce((n, a) => n + a.tokens, 0) / all.length).toFixed(0)} tokens an answer`);

const [first, ...rest] = process.argv.slice(2);
if (first === '--show') {
  const files = rest.map((f) => ({ f, all: JSON.parse(readFileSync(f, 'utf8')) as Answer[] }));
  USED.forEach(([, ask], i) => { console.log(`\n${ask}`); for (const { f, all } of files) console.log(`  ${all[i].right ? 'ok ' : 'NO '} ${f.split('/').at(-1)}: ${all[i].said.replace(/\s+/g, ' ').slice(0, 220)}`); });
  console.log(''); for (const { f, all } of files) total(f, all);
} else {
  const out: Answer[] = new Array(USED.length);
  let next = 0;
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 4) }, async () => {
    for (let i = next++; i < USED.length; i = next++) {
      const [kind, ask, want] = USED[i], t = performance.now();
      const r = await fetch(`${first}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [...(process.env.SYSTEM ? [{ role: 'system', content: process.env.SYSTEM }] : []), { role: 'user', content: ask }], max_tokens: 160, ...(process.env.SEED && { seed: Number(process.env.SEED) }), ...(process.env.TEMPERATURE && { temperature: Number(process.env.TEMPERATURE) }) }) });
      if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
      const j = await r.json() as { choices: { message: { content: string } }[]; usage?: { completion_tokens: number } }, said = j.choices[0].message.content.trim();
      out[i] = { kind, ask, said, right: want.test(said), seconds: (performance.now() - t) / 1000, tokens: j.usage?.completion_tokens ?? 0 };
    }
  }));
  if (rest[0]) writeFileSync(rest[0], JSON.stringify(out, null, 1));
  total(first, out);
}
