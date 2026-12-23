// The first word a model said through seats, from docs/glm to what the site draws: GLM-5.2's from first-word.json, and with
// --newer GLM-5.4's from first-word-5.4.json, which stops at its middle layers twice.
//   node web/scripts/first-word.mjs [--newer]  (--draft writes made-up seats, to look at and never to ship)
import { readFileSync, writeFileSync } from 'node:fs';
const name = process.argv.includes('--newer') ? 'first-word-5.4.json' : 'first-word.json', FIRST = 3, LAYERS = 75, PER = 8;
const from = new URL(`../../docs/glm/${name}`, import.meta.url), to = new URL(`../src/data/${name}`, import.meta.url);
let run;
if (process.argv.includes('--draft')) {
  const words = ['A', ' quorum', ' is', ' the', ' minimum', ' number', ' of'], tokens = words.length + 2, taste = Array.from({ length: LAYERS }, () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)));
  const eight = (l) => { const s = new Set(); while (s.size < PER) s.add(Math.random() < 0.3 ? taste[l][Math.floor(Math.random() * 12)] : Math.floor(Math.random() * 256)); return [...s].map((e) => [e, 0.3]); };
  run = { draft: true, words, tokens: Array(tokens).fill(0), seats: { next: [{ word: ' draft', chance: 0.5 }] }, original: { next: [{ word: ' draft', chance: 0.5 }] }, seatCalls: tokens * LAYERS * PER, distinctSeats: 1, layers: Array.from({ length: LAYERS }, (_, l) => ({ layer: FIRST + l, calls: tokens * PER, picks: Array.from({ length: tokens }, () => eight(l)) })) };
} else run = JSON.parse(readFileSync(from, 'utf8'));
const layers = run.layers.filter((l) => l.calls), skip = run.tokens.length - run.words.length;
if (new Set(layers.map((l) => l.layer)).size !== LAYERS || layers.some((l) => l.picks.length !== run.tokens.length || l.picks.some((p) => p.length !== PER))) throw new Error('that run did not call eight seats a token in every expert layer');
const picks = Buffer.alloc(run.words.length * layers.length * PER);
layers.forEach((l, i) => l.picks.slice(skip).forEach((p, w) => p.map(([e]) => e).sort((a, b) => a - b).forEach((e, k) => { picks[(w * layers.length + i) * PER + k] = e; })));
const first = (side) => ({ word: side.next[0].word, chance: side.next[0].chance });
const out = { draft: !!run.draft, words: run.words, seats: first(run.seats), original: first(run.original), calls: run.seatCalls, distinct: run.distinctSeats, ...(layers.length > LAYERS && { stops: layers.map((l) => l.layer - FIRST) }), picks: picks.toString('base64') };
writeFileSync(to, `${JSON.stringify(out, null, 1)}\n`);
console.log({ ...out, picks: `${picks.length} seat numbers` });
