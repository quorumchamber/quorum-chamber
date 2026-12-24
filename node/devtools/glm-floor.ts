// How much GLM-5.2's floor loses when it is packed, on the real model and on real sentences. The vectors come from the state
// files glm-word leaves behind: each one holds every token of its sentence as the model has it before some layer. That
// layer's attention, gate and shared expert are then asked with their weights as published, packed once and packed twice.
//   npx tsx devtools/glm-floor.ts out.json state-a.json state-b.json ...
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Checkpoint, GLM_REPO } from '../src/glm/checkpoint.ts';
import { FloorLayer, GLM_FLOOR, HEAD_STEP, asPublished, chances, embed, nextToken, type FloorShape, type Mats } from '../src/glm/floor.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { packed, widest } from '../src/glm/packed.ts';
import { matrixBytes, packPasses, unpackMatrix, type Passes } from '../src/glm/q4.ts';
import { cosine, relative } from '../src/glm/trial.ts';
if (!process.env.BASE) await import('./github-only.ts');

const s: FloorShape = process.env.SHAPE ? JSON.parse(readFileSync(process.env.SHAPE, 'utf8')).shape : GLM_FLOOR;
const from = new Checkpoint(process.env.BASE ?? GLM_REPO), [outFile, ...states] = process.argv.slice(2);
const threads = await FloorThreads.open(availableParallelism(), widest(s)), kinds: { passes: Passes; mats: Mats }[] = ([1, 2] as const).map((passes) => ({ passes, mats: packed(from, { passes, shape: s, threads }) }));
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length, less = (a: Float64Array, b: Float64Array) => a.map((v, i) => v - b[i]);
type Row = { layer: number; tokens: number; passes: Passes; attention: number; own: number; after: number; samePicks: number; picks: number; loadS: number; tokenMs: number };
const rows: Row[] = [], timed = async <T>(run: () => T | Promise<T>) => { const t = performance.now(); return { v: await run(), ms: performance.now() - t }; };

/** One layer on the vectors it really gets. `attention` and `own` are the cosine of what each part adds to a token. */
async function layerOf(layer: number, xs: Float64Array[]) {
  const look = (f: FloorLayer) => f.attend(xs).map((x) => { const { shown, picks } = f.route(x); return { x, shown, picks, own: less(f.finish(x, shown, null, new Map()), x) }; });
  const want = look(await FloorLayer.read(from, layer, s));
  for (const { passes, mats } of kinds) {
    const { v: f, ms: load } = await timed(() => FloorLayer.read(from, layer, s, mats)), { v: got, ms } = await timed(() => look(f));
    const both = want.flatMap((w, t) => [...(w.picks?.keys() ?? [])].map((e) => got[t].picks!.has(e)));
    rows.push({
      layer, tokens: xs.length, passes, attention: mean(want.map((w, t) => cosine(less(w.x, xs[t]), less(got[t].x, xs[t])))), own: mean(want.map((w, t) => cosine(w.own, got[t].own))),
      after: Math.max(...want.map((w, t) => relative(w.x, got[t].x))), samePicks: both.filter(Boolean).length, picks: both.length, loadS: Math.round(load / 1000), tokenMs: Math.round(ms / xs.length),
    });
    console.log(JSON.stringify(rows.at(-1)));
  }
  return want.map((w) => w.x.map((v, i) => v + w.own[i]));
}

const read = states.map((f) => JSON.parse(readFileSync(f, 'utf8')) as { tokens: number[]; next: number; full: number[][] });
let xs = await embed(from, read[0].tokens, s);
for (let l = 0; l < s.dense; l++) xs = await layerOf(l, xs);
let head: unknown = null;
for (const st of read) {
  const at = st.full.map((x) => Float64Array.from(x));
  if (st.next < s.layers) { await layerOf(st.next, at); continue; }
  const top = async (mats?: Mats) => chances((await nextToken(from, [at.at(-1)!], s, HEAD_STEP, mats ?? asPublished(from)))[0], 5);
  head = { published: await top(), once: await top(kinds[0].mats), twice: await top(kinds[1].mats) };
  console.log(JSON.stringify(head));
}
/** A corner of one real matrix, and what each packing gets wrong there, to be drawn. */
async function corner(name: string, all: number, cols: number) {
  const R = Math.min(64, all), C = Math.min(128, cols), w = await from.rows(name, 0, R, all, cols), one = matrixBytes(R, cols), blob = packPasses(w, R, cols, 2), a = unpackMatrix(blob.subarray(0, one), R, cols), b = unpackMatrix(blob.subarray(one), R, cols);
  const cut = (at: (i: number) => number) => Array.from({ length: R * C }, (_, k) => +at(Math.floor(k / C) * cols + (k % C)).toPrecision(4)), size = (at: (i: number) => number) => Math.sqrt(w.reduce((t, _, i) => t + at(i) ** 2, 0) / w.length);
  return { name, rows: R, cols: C, weights: cut((i) => w[i]), once: cut((i) => a[i] - w[i]), twice: cut((i) => a[i] + b[i] - w[i]), rms: { weights: size((i) => w[i]), once: size((i) => a[i] - w[i]), twice: size((i) => a[i] + b[i] - w[i]) } };
}
const middle = Math.floor(s.layers / 2), sample = await corner(`model.layers.${middle}.self_attn.o_proj.weight`, s.hidden, s.heads * s.value);
console.log(JSON.stringify(sample.rms));
writeFileSync(outFile, `${JSON.stringify({ model: process.env.SHAPE ? 'small test model' : 'zai-org/GLM-5.2', run: process.env.RUN ?? null, rows, head, sample })}\n`);
