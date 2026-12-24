// What is each seat of the live demo's model good at? Reads our own short texts, three for each of twelve subjects
// (docs/olmoe/topics-texts.json), and writes down which seats the model called for every token, with the same arithmetic the
// live floor uses. Nothing is generated: the model only reads. One layer's experts are in memory at a time.
//
// Reads real weights, so it runs on GitHub: gh workflow run olmoe-topics.yml
// Anywhere else it runs the plumbing with made-up weights and downloads nothing.
//
//   npx tsx devtools/olmoe-topics.ts out/topics-raw.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { Arena, quantMatrixBf16, type QBatch } from '../src/real/arena.ts';
import { expertTensors, forward, loadFloor, OLMOE, runExpert, seatCount, seatOf, Session, subBatch, type Expert, type ExpertCall, type ExpertJob, type MoeConfig } from '../src/real/moe.ts';
import { HubSource, pool, type TensorSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';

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

const threads = Math.min(4, availableParallelism());
const a = new Arena({ threads }), f = await loadFloor(a, src, c);
say(`floor loaded, ${threads} threads`);

/** One layer's experts, read ahead of time and packed into the same memory layer after layer. */
const names = (layer: number) => Array.from({ length: c.experts }, (_, e) => seatOf(c, layer, e));
const fetchLayer = (layer: number) => pool(names(layer), 24, async (seat) => {
  const n = expertTensors(c, seat);
  return { seat, raw: await Promise.all([src.read(n.gate), src.read(n.up), src.read(n.down)]) };
});
const room = new Arena({ threads }), top = room as unknown as { top: number }, mark = top.top;
let ahead = fetchLayer(0);

type Ask = { x: QBatch; jobs: ExpertJob[]; done: (y: Float32Array[]) => void; fail: (e: unknown) => void };
let waiting: Ask[] = [];
async function together(layer: number, asks: Ask[]) {
  const raw = await ahead;
  if (layer + 1 < c.layers) (ahead = fetchLayer(layer + 1)).catch(() => {});
  top.top = mark;
  const experts: Expert[] = raw.map(({ seat, raw: [g, u, d] }) => ({
    seat, gate: quantMatrixBf16(room, g, c.inter, c.hidden), up: quantMatrixBf16(room, u, c.inter, c.hidden), down: quantMatrixBf16(room, d, c.hidden, c.inter),
  }));
  const from: number[] = [];
  let t = 0;
  for (const s of asks) { from.push(t); t += s.x.t; }
  const all: QBatch = { q: new Int16Array(t * c.hidden), scale: new Float64Array(t), t, n: c.hidden };
  asks.forEach((s, i) => { all.q.set(s.x.q, from[i] * c.hidden); all.scale.set(s.x.scale, from[i]); });
  const answers = asks.map((s) => new Array<Float32Array>(s.jobs.length)), by = new Map<number, { i: number; j: number; tok: number }[]>();
  asks.forEach((s, i) => s.jobs.forEach((job, j) => {
    const list = by.get(job.seat) ?? [];
    list.push({ i, j, tok: from[i] + job.tok });
    by.set(job.seat, list);
  }));
  for (const e of experts) {
    const list = by.get(e.seat) ?? [];
    for (let k = 0; k < list.length; k += 64) {
      const part = list.slice(k, k + 64), y = runExpert(room, c, e, subBatch(all, part.map((p) => p.tok)));
      part.forEach((p, m) => (answers[p.i][p.j] = y.slice(m * c.hidden, (m + 1) * c.hidden)));
    }
  }
  say(`layer ${layer + 1} of ${c.layers}: ${asks.reduce((n, s) => n + s.jobs.length, 0)} calls to ${by.size} seats`);
  asks.forEach((s, i) => s.done(answers[i]));
}
const experts: ExpertCall = (layer, x, jobs) => new Promise((done, fail) => {
  waiting.push({ x, jobs, done, fail });
  if (waiting.length < texts.length) return;
  const asks = waiting;
  waiting = [];
  together(layer, asks).catch((e) => asks.forEach((s) => s.fail(e)));
});

const runs = await Promise.all(texts.map((t) => forward(a, f, new Session(c), t.ids, experts, true)));

// How well the model guessed each next token: a model that read its weights wrong would be lost here.
let loss = 0, n = 0;
runs.forEach((r, i) => r.after.slice(0, -1).forEach((l, k) => {
  let max = -Infinity;
  for (const v of l) if (v > max) max = v;
  let sum = 0;
  for (const v of l) sum += Math.exp(v - max);
  loss += Math.log(sum) - (l[texts[i].ids[k + 1]] - max);
  n++;
}));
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
await Promise.all([a.close(), room.close()]);
