// GLM-5.2's first word through seats, from docs/glm/first-word.json to what the site draws.
//   node web/scripts/first-word.mjs            (--draft writes made-up seats, to look at and never to ship)
import { readFileSync, writeFileSync } from 'node:fs';
const from = new URL('../../docs/glm/first-word.json', import.meta.url), to = new URL('../src/data/first-word.json', import.meta.url), LAYERS = 75, PER = 8;
let run;
if (process.argv.includes('--draft')) {
  const words = ['A', ' quorum', ' is', ' the', ' minimum', ' number', ' of'], tokens = words.length + 2, taste = Array.from({ length: LAYERS }, () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)));
  const eight = (l) => { const s = new Set(); while (s.size < PER) s.add(Math.random() < 0.3 ? taste[l][Math.floor(Math.random() * 12)] : Math.floor(Math.random() * 256)); return [...s].map((e) => [e, 0.3]); };
  run = { draft: true, words, tokens: Array(tokens).fill(0), seats: { next: [{ word: ' draft', chance: 0.5 }] }, original: { next: [{ word: ' draft', chance: 0.5 }] }, seatCalls: tokens * LAYERS * PER, distinctSeats: 1, layers: Array.from({ length: LAYERS }, (_, l) => ({ calls: tokens * PER, picks: Array.from({ length: tokens }, () => eight(l)) })) };
} else run = JSON.parse(readFileSync(from, 'utf8'));
const layers = run.layers.filter((l) => l.calls), skip = run.tokens.length - run.words.length;
if (layers.length !== LAYERS || layers.some((l) => l.picks.length !== run.tokens.length || l.picks.some((p) => p.length !== PER))) throw new Error('that run did not call eight seats a token in every expert layer');
const picks = Buffer.alloc(run.words.length * LAYERS * PER);
layers.forEach((l, i) => l.picks.slice(skip).forEach((p, w) => p.map(([e]) => e).sort((a, b) => a - b).forEach((e, k) => { picks[(w * LAYERS + i) * PER + k] = e; })));
const first = (side) => ({ word: side.next[0].word, chance: side.next[0].chance });
const out = { draft: !!run.draft, words: run.words, seats: first(run.seats), original: first(run.original), calls: run.seatCalls, distinct: run.distinctSeats, picks: picks.toString('base64') };
writeFileSync(to, `${JSON.stringify(out, null, 1)}\n`);
console.log({ ...out, picks: `${picks.length} seat numbers` });
