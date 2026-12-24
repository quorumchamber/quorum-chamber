// Turns the run of olmoe-topics.yml into the file the site's map reads, and says how much of it could be luck.
//
//   npx tsx devtools/subjects.ts [../docs/olmoe/topics-raw.json.gz]
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { count, subjects, type Raw, type Text } from './subjects-core.ts';

const file = process.argv[2] ?? '../docs/olmoe/topics-raw.json.gz', bytes = readFileSync(file);
const raw = JSON.parse((file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')) as Raw, texts = count(raw), is = subjects(texts);
const having = is.favorite.filter((f) => f >= 0).length;
console.log(`${raw.model}: ${texts.length} texts, ${is.words.reduce((a, b) => a + b, 0)} words, ${having} of ${is.favorite.length} seats have a subject`);
is.names.forEach((name, i) => {
  const mine = is.favorite.flatMap((f, s) => (f === i ? [s] : [])), rest = (s: number) => (is.rate[s].reduce((a, b) => a + b, 0) - is.rate[s][i]) / (is.names.length - 1);
  const top = mine.sort((a, b) => is.rate[b][i] / (rest(b) + 0.01) - is.rate[a][i] / (rest(a) + 0.01)).slice(0, 4);
  console.log(`  ${name.padEnd(11)} ${String(mine.length).padStart(4)} seats   ${top.map((s) => `${s}: ${(is.rate[s][i] * 100).toFixed(0)}% against ${(rest(s) * 100).toFixed(1)}%`).join('   ')}`);
});

// The same count with the texts dealt out at random, three from different subjects under each name.
let seed = 7;
const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const luck: number[] = [];
while (luck.length < 40) {
  const deck = [...texts];
  for (let i = deck.length - 1; i > 0; i--) { const j = next(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const per = texts.length / is.names.length, hands = is.names.map((_, i) => deck.slice(i * per, (i + 1) * per));
  if (hands.some((h) => new Set(h.map((t) => t.topic)).size < per)) continue;
  luck.push(subjects(hands.flatMap((h, i) => h.map((t): Text => ({ ...t, topic: is.names[i] })))).favorite.filter((f) => f >= 0).length);
}
console.log(`with shuffled texts: ${(luck.reduce((a, b) => a + b, 0) / luck.length).toFixed(0)} seats on average, ${Math.max(...luck)} at most in ${luck.length} tries`);

writeFileSync(new URL('../../web/public/olmoe.subjects.json', import.meta.url), `${JSON.stringify({
  model: raw.model, names: is.names, words: is.words,
  /** One byte for each seat and subject: the part of the subject's words that called the seat, in half percents. */
  rate: Buffer.from(is.rate.flatMap((r) => r.map((v) => Math.round(v * 200)))).toString('base64'),
  /** The subject each seat is called for, 255 for none. */
  favorite: Buffer.from(is.favorite.map((f) => (f < 0 ? 255 : f))).toString('base64'),
})}\n`);
