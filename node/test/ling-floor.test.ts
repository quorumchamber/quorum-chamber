import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FloorLayer, embed, goOn, nextToken, reading, type FloorShape, type Reading } from '../src/glm/floor.ts';
import { original, type Weights } from '../src/glm/trial.ts';
import { serveFiles } from './published.ts';

// A random model with Ling-3.0's architecture, and what the published way of working it out answers (devtools/ling-tiny.py).
const at = (f: string) => readFileSync(new URL(`fixtures/ling-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[]; called: number[][][]; after_layer: number[][]; logits: number[][] }, s = want.shape;
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint, layers: FloorLayer[], start: Float64Array[];
const experts = new Map<string, Weights>();
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
  layers = await Promise.all(Array.from({ length: s.layers }, (_, i) => FloorLayer.read(from, i, s)));
  start = await embed(from, want.tokens, s);
  for (let l = s.dense; l < s.layers; l++) for (let e = 0; e < s.experts; e++) {
    const n = (m: string) => `model.layers.${l}.mlp.experts.${e}.${m}_proj.weight`;
    experts.set(`${l}.${e}`, { g: await from.matrix(n('gate'), s.inter, s.hidden), u: await from.matrix(n('up'), s.inter, s.hidden), d: await from.matrix(n('down'), s.hidden, s.inter) });
  }
});
after(() => site.close());

const through = (layer: FloorLayer, xs: Float64Array[], kept?: Reading, called?: number[][]) => layer.attend(xs, kept).map((x) => {
  const { shown, picks } = layer.route(x);
  called?.push([...(picks?.keys() ?? [])].sort((a, b) => a - b));
  return layer.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, original(experts.get(`${layer.layer}.${e}`)!, shown, s)])));
});
const near = (got: ArrayLike<number>, exp: number[], within: number, what: string) => exp.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < within * Math.max(1, Math.abs(v)), `${what} ${i}: ${got[i]} is not ${v}`));
const pasts = () => layers.map((l) => reading(s, 24, undefined, l.layer));
const read = (xs: Float64Array[], into: Reading[]) => layers.reduce((v, l, i) => through(l, v, into[i]), xs);
const logits = (xs: Float64Array[]) => nextToken(from, xs, s, 40);

test('the floor and its seats give the published answer for every token, layer by layer', async () => {
  let xs = start;
  layers.forEach((l, i) => {
    const called: number[][] = [];
    xs = through(l, xs, undefined, called);
    near(xs.at(-1)!, want.after_layer[i], 2e-5, `layer ${i} value`);
    if (i >= s.dense) assert.deepEqual(called, want.called[i - s.dense], `layer ${i} calls the same experts`);
  });
  const got = await logits(xs);
  want.logits.forEach((row, t) => near(got[t], row, 5e-5, `token ${t} logit`));
});

test('one token at a time, or a few and then the rest, gives the same bits', async () => {
  const whole = (await logits(read(start, pasts()))).at(-1)!;
  for (const cuts of [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [5], [2, 3, 9]]) {
    const own = pasts();
    let last: Float64Array[] = [];
    [0, ...cuts].forEach((a, i, all) => { last = read(start.slice(a, all[i + 1]), own); });
    assert.deepEqual((await logits(last)).at(-1), whole, `cut at ${cuts}`);
  }
});

test('words that turn out wrong are taken back, all of the last ones or a few', async () => {
  const whole = (await logits(read(start, pasts()))).at(-1)!, wrong = start.slice(0, 4).reverse();
  for (const right of [0, 1, 3]) {
    const own = pasts();
    read(start.slice(0, 6), own);
    read([...start.slice(6, 6 + right), ...wrong], own);
    own.forEach((p) => { p.count = 6 + right; });
    assert.deepEqual((await logits(read(start.slice(6 + right), own))).at(-1), whole, `${right} of them were right`);
  }
  const own = pasts();
  read(start.slice(0, 6), own); read(start.slice(6, 7), own); read(start.slice(7, 8), own);
  own.forEach((p) => { p.count = 6; });
  assert.throws(() => read(start.slice(6), own), /cannot go back to 6/);
});

test('two conversations go on from one start', async () => {
  const whole = (await logits(read(start, pasts()))).at(-1)!, first = pasts();
  read(start.slice(0, 5), first);
  const on = () => layers.map((l, i) => goOn(s, first[i], want.tokens.length, undefined, 5, false, l.layer)), a = on(), b = on();
  read(start.slice(0, 2), a);
  assert.deepEqual((await logits(read(start.slice(5), b))).at(-1), whole);
  assert.throws(() => layers.map((l, i) => goOn(s, first[i], 12, undefined, 3, false, l.layer)), /cannot be cut at 3 words/);
});
