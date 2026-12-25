// Turns what glm-word.ts kept (KEEP) into the files the floor hands out from: the experts GLM-5.2 asked for the word after the
// sentence, what it asked them, and the fingerprints of what they answered.
//   npx tsx devtools/glm-600.ts <folder with word.json and asked/> "the word"
import { readFileSync, writeFileSync } from 'node:fs';
import { vectorBytes } from '../src/glm/runtime.ts';
import { Crowd, type WordFile } from '../src/real/crowd.ts';

const [from, word] = process.argv.slice(2), said = JSON.parse(readFileSync(`${from}/word.json`, 'utf8')) as { model: string; text: string; tokens: number[]; run: string | null; seats: { next: { word: string }[] }; layers: { layer: number; calls: number; picks: [number, number][][] }[] };
const first = 3, per = 256, top = 8, vector = vectorBytes(), at = said.tokens.length - 1, rows = said.layers.filter((l) => l.calls);
if (said.model !== 'zai-org/GLM-5.2' || rows.length !== 75) throw new Error('that is not a whole word of GLM-5.2');
if (said.seats.next[0].word.trim() !== word) throw new Error(`the seats said “${said.seats.next[0].word}”`);
const asked: Buffer[] = [], experts: number[] = [], right: Buffer[] = [];
rows.forEach(({ layer, picks }, i) => {
  if (layer !== first + i) throw new Error(`layer ${layer} is out of place`);
  const all = readFileSync(`${from}/asked/${layer}.bin`), prints = (JSON.parse(readFileSync(`${from}/asked/${layer}.json`, 'utf8')) as Record<string, string>[])[at], mine = Object.keys(prints).map(Number).sort((a, b) => a - b);
  if (all.length !== vector * said.tokens.length || mine.length !== top || `${mine}` !== `${picks[at].map(([e]) => e).sort((a, b) => a - b)}`) throw new Error(`layer ${layer} is not whole`);
  asked.push(all.subarray(at * vector, (at + 1) * vector));
  for (const e of mine) { experts.push(e); right.push(Buffer.from(prints[e].slice(0, 16), 'hex')); }
});
const file: WordFile = { text: said.text, word, first, per, layers: rows.length, top, vector, experts: Buffer.from(experts).toString('base64'), right: Buffer.concat(right).toString('base64'), run: said.run }, bin = Buffer.concat(asked);
new Crowd(file, bin);
const to = new URL('../proof/word-600', import.meta.url).pathname;
writeFileSync(`${to}.json`, `${JSON.stringify(file)}\n`);
writeFileSync(`${to}.bin`, bin);
// The run of 2026-12-22 asked for the same word. The page's picture of it was drawn from that one.
const before = JSON.parse(readFileSync(new URL('../../docs/glm/first-word.json', import.meta.url), 'utf8')) as typeof said, was = before.layers.filter((l) => l.calls), same = rows.reduce((n, r, i) => n + r.picks[at].filter(([e]) => was[i].picks[at].some(([o]) => o === e)).length, 0);
console.log(`${experts.length} experts, ${(bin.length / 1000).toFixed(0)} KB of questions; ${same} of them are the ones the first run asked`);
