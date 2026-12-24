// What is each seat of the live demo's model good at? Reads our own short texts, three for each of twelve subjects
// (docs/olmoe/topics-texts.json), and writes down which seats the model called for every token, with the same arithmetic the
// live floor uses. Nothing is generated: the model only reads. One layer's experts are in memory at a time.
//
// Reads real weights, so it runs on GitHub: gh workflow run olmoe-topics.yml
// Anywhere else it runs the plumbing with made-up weights and downloads nothing.
//
//   npx tsx devtools/olmoe-topics.ts out/topics-raw.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Arena } from '../src/real/arena.ts';
import { forward, loadFloor, OLMOE, seatCount, Session, type MoeConfig } from '../src/real/moe.ts';
import { HubSource, type TensorSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { byLayer, guesses, threads } from './by-layer.ts';

const out = process.argv[2] ?? 'out/topics-raw.json', began = performance.now();
const say = (s: string) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(6)} s  ${s}`);

let c: MoeConfig = OLMOE, src: TensorSource = new HubSource(OLMOE.repo, OLMOE.revision);
if (process.env.GITHUB_ACTIONS !== 'true') {
  const r = await import('../test/random-moe.ts');
  c = r.C;
  src = new r.Random(c);
}
const topics = JSON.parse(readFileSync(new URL('../../docs/olmoe/topics-texts.json', import.meta.url), 'utf8')) as { topic: string; texts: string[] }[];
const tok = new Tokenizer(await src.readJson('tokenizer.json'));
const texts = topics.flatMap((t) => t.texts.map((text) => ({ topic: t.topic, ids: [c.bos, ...tok.encodeText(text)] })));
const tokens = texts.reduce((n, t) => n + t.ids.length, 0);
say(`${c.name}: ${texts.length} texts, ${tokens} tokens, ${(tokens * c.layers * c.topK).toLocaleString('en-US')} calls`);

const a = new Arena({ threads }), f = await loadFloor(a, src, c);
say(`floor loaded, ${threads} threads`);

const { call: experts, close } = byLayer(c, src, texts.length, say);

const runs = await Promise.all(texts.map((t) => forward(a, f, new Session(c), t.ids, experts, true)));

// How well the model guessed each next token: a model that read its weights wrong would be lost here.
const each = runs.flatMap((r, i) => guesses(r.after, texts[i].ids).loss), n = each.length;
let loss = 0;
for (const v of each) loss += v;
say(`average surprise ${(loss / n).toFixed(3)} nats over ${n} tokens (a blind guess: ${Math.log(c.vocab).toFixed(1)})`);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({
  model: c.name, revision: c.revision, layers: c.layers, experts: c.experts, topK: c.topK, loss: loss / n, seats: seatCount(c),
  texts: texts.map((t, i) => ({
    topic: t.topic, tokens: t.ids.map((id) => tok.decode([id])),
    /** For every token and layer, the experts called and how much each answer counted, 0 to 255. */
    experts: Buffer.from(runs[i].routes.flatMap((ls) => ls.flatMap((r) => r.seats.map((s) => s % c.experts)))).toString('base64'),
    weights: Buffer.from(runs[i].routes.flatMap((ls) => ls.flatMap((r) => r.weights.map((w) => Math.round(w * 255))))).toString('base64'),
  })),
}));
say(`wrote ${out}`);
await Promise.all([a.close(), close()]);
