import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FloorLayer, chances, embed, nextToken, reading, type FloorShape, type Reading } from '../src/glm/floor.ts';
import { original, type Weights } from '../src/glm/trial.ts';
import { serveFiles } from './published.ts';

// A random model with GLM-5.2's architecture, and what the published code answers with it (devtools/glm-tiny.py).
const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[]; after_layer: number[][]; logits: number[][] }, s = want.shape;
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint, layers: FloorLayer[];
const experts = new Map<string, Weights>();
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
  layers = await Promise.all(Array.from({ length: s.layers }, (_, i) => FloorLayer.read(from, i, s)));
  for (let l = s.dense; l < s.layers; l++) for (let e = 0; e < s.experts; e++) {
    const n = (m: string) => `model.layers.${l}.mlp.experts.${e}.${m}_proj.weight`;
    experts.set(`${l}.${e}`, { g: await from.matrix(n('gate'), s.inter, s.hidden), u: await from.matrix(n('up'), s.inter, s.hidden), d: await from.matrix(n('down'), s.hidden, s.inter) });
  }
});
after(() => site.close());

const through = (layer: FloorLayer, xs: Float64Array[], kept?: Reading) => layer.attend(xs, kept).map((x) => {
  const { shown, picks } = layer.route(x);
  return layer.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, original(experts.get(`${layer.layer}.${e}`)!, shown, s)])));
});
const near = (got: ArrayLike<number>, exp: number[], within: number, what: string) => exp.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < within, `${what} ${i}: ${got[i]} is not ${v}`));

test('the floor and its seats give the published code\'s answer for every token', async () => {
  let xs = await embed(from, want.tokens, s);
  layers.forEach((l, i) => { xs = through(l, xs); if (want.after_layer[i]) near(xs.at(-1)!, want.after_layer[i], 2e-4, `layer ${i} value`); });
  const got = await nextToken(from, xs, s, 40);
  want.logits.forEach((row, t) => near(got[t], row, 5e-4, `token ${t} logit`));
});

test('reading one token at a time gives the same answer as reading them together', async () => {
  const pasts = layers.map(() => reading(s, want.tokens.length)), start = await embed(from, want.tokens, s);
  let last: Float64Array[] = [];
  for (const x of start) { last = [x]; layers.forEach((l, i) => { last = through(l, last, pasts[i]); }); }
  near((await nextToken(from, last, s))[0], want.logits.at(-1)!, 5e-4, 'logit');
});

test('it refuses a conversation longer than it can read exactly, and a missing seat', () => {
  assert.throws(() => layers[0].attend(Array.from({ length: s.window + 1 }, () => new Float64Array(s.hidden))), /2048 tokens at most/);
  const x = Float64Array.from({ length: s.hidden }, (_, i) => Math.sin(i)), { shown, picks } = layers[1].route(x);
  assert.equal(picks!.size, s.called);
  assert.throws(() => layers[1].finish(x, shown, picks, new Map()), /no answer from expert/);
});

test('chances add up over the whole vocabulary', () => {
  const c = chances(Float64Array.of(1, 3, 2, 900), 4);
  assert.equal(c[0].token, 3); assert.equal(c[0].chance, 1);
  const d = chances(Float64Array.of(0, Math.log(3)), 2);
  assert.deepEqual(d.map((v) => [v.token, +v.chance.toFixed(6)]), [[1, 0.75], [0, 0.25]]);
});
