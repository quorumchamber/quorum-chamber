// The first answer Qwen3 30B gave through seats, from docs/qwen to what the site draws: every piece of the answer and the
// eight seats it called in each of 48 layers.
//   node web/scripts/qwen-answer.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const LAYERS = 48, PER = 128, TOP = 8;
const run = JSON.parse(readFileSync(new URL('../../docs/qwen/first-answer.json', import.meta.url), 'utf8'));
const picks = Buffer.concat(run.words.map(({ text, seats }) => {
  if (seats.length !== LAYERS * TOP || seats.some((s, i) => Math.floor(s / PER) !== Math.floor(i / TOP))) throw new Error(`"${text}" did not call eight seats in every layer`);
  return Buffer.from(seats.map((s) => s % PER));
}));
if (run.words.map((w) => w.text).join('') !== run.answer) throw new Error('the pieces are not the answer');
const seats = run.words.flatMap((w) => w.seats), out = { question: run.question, words: run.words.map((w) => w.text), calls: seats.length, distinct: new Set(seats).size, picks: picks.toString('base64') };
writeFileSync(new URL('../src/data/qwen-answer.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log({ ...out, picks: `${picks.length} seat numbers` });
