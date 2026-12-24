// Two lines of a poem GLM-5.2 read through seats, from docs/glm/poem.json (node/devtools/glm-word.ts) to what /poem/ draws.
//   node web/scripts/poem.mjs   (--draft writes made-up guesses, to look at and never to ship)
import { readFileSync, writeFileSync } from 'node:fs';
const FIRST = 3, LAYERS = 75, PER = 8, to = new URL('../src/data/poem.json', import.meta.url);
let run;
if (process.argv.includes('--draft')) {
  const words = ["'T", 'was', ' the', ' night', ' before', ' Christmas', ',', ' when', ' all', ' through', ' the', ' house', '\n', 'Not', ' a', ' creature', ' was', ' stirring', ',', ' not', ' even', ' a', ' mouse'];
  const eight = () => { const s = new Set(); while (s.size < PER) s.add(Math.floor(Math.random() ** 2 * 256)); return [...s].map((e) => [e, 0.3]); };
  const side = (w, k) => { const ok = (k * 7) % 5 !== 0, c = 0.35 + ((k * 13) % 60) / 100; return { next: [{ word: ok ? w : ' draft', chance: c }, { word: ok ? ' draft' : w, chance: (1 - c) / 2 }, { word: ' third', chance: (1 - c) / 4 }], real: { chance: ok ? c : (1 - c) / 2, rank: ok ? 1 : 2 } }; };
  run = { draft: true, words, tokens: Array(words.length + 2).fill(0), page: words.map((word, k) => ({ word, seats: side(word, k), original: side(word, k + 1) })), seats: { next: [{ word: ';', chance: 0.6 }] }, original: { next: [{ word: ';', chance: 0.6 }] }, seatCalls: (words.length + 2) * 600, distinctSeats: 7000, layers: Array.from({ length: LAYERS }, (_, l) => ({ layer: l + FIRST, calls: 1, picks: Array.from({ length: words.length + 2 }, eight) })) };
} else run = JSON.parse(readFileSync(new URL('../../docs/glm/poem.json', import.meta.url), 'utf8'));
const layers = run.layers.filter((l) => l.calls), skip = run.tokens.length - run.words.length;
if (skip !== 2 || run.page.length !== run.words.length || layers.length !== LAYERS || layers.some((l) => l.picks.length !== run.tokens.length || l.picks.some((p) => p.length !== PER))) throw new Error('that run did not call eight seats a token in every expert layer');
const picks = Buffer.alloc(run.words.length * LAYERS * PER);
layers.forEach((l, i) => l.picks.slice(skip).forEach((p, w) => p.map(([e]) => e).sort((a, b) => a - b).forEach((e, k) => { picks[(w * LAYERS + i) * PER + k] = e; })));
const trim = (v) => +v.toFixed(4), side = (g) => ({ said: g.next.slice(0, 3).map((n) => [n.word, trim(n.chance)]), chance: trim(g.real.chance), rank: g.real.rank });
const out = { draft: !!run.draft, words: run.page.map((g) => ({ word: g.word, seats: side(g.seats), original: side(g.original) })), calls: run.seatCalls, distinct: run.distinctSeats, picks: picks.toString('base64') };
writeFileSync(to, `${JSON.stringify(out)}\n`);
console.log({ words: out.words.length, calls: out.calls, distinct: out.distinct, seats: out.words.slice(1).filter((w) => w.seats.rank === 1).length, original: out.words.slice(1).filter((w) => w.original.rank === 1).length, of: out.words.length - 1 });
