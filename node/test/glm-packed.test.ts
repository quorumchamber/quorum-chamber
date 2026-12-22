import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FloorLayer, HEAD_STEP, asPublished, embed, nextToken, type FloorShape, type Mats, type Picks } from '../src/glm/floor.ts';
import { floorBytes, packed } from '../src/glm/packed.ts';
import { matrixBytes, packPasses, unpackMatrix } from '../src/glm/q4.ts';
import { cosine, original, relative, type Weights } from '../src/glm/trial.ts';
import { serveFiles } from './published.ts';

const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[]; logits: number[][] }, s = want.shape;
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint;
const experts = new Map<string, Weights>(), dir = mkdtempSync(join(tmpdir(), 'floor-'));
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
  for (let l = s.dense; l < s.layers; l++) for (let e = 0; e < s.experts; e++) {
    const n = (m: string) => `model.layers.${l}.mlp.experts.${e}.${m}_proj.weight`;
    experts.set(`${l}.${e}`, { g: await from.matrix(n('gate'), s.inter, s.hidden), u: await from.matrix(n('up'), s.inter, s.hidden), d: await from.matrix(n('down'), s.hidden, s.inter) });
  }
});
after(() => { site.close(); rmSync(dir, { recursive: true, force: true }); });

/** Which experts the published model calls, by layer and token. */
const called: (Picks | null)[][] = [];
/**
 * The whole model over the fixture's tokens with the floor's matrices from `mats` and the experts as published. Its random
 * gates are close to ties, so a small error can flip a pick and hide its own size: `same` keeps the published picks.
 */
async function logits(mats: Mats, same = true): Promise<Float64Array[]> {
  let xs = await embed(from, want.tokens, s);
  for (let l = 0; l < s.layers; l++) {
    const layer = await FloorLayer.read(from, l, s, mats);
    called[l] ??= [];
    xs = layer.attend(xs).map((x, t) => {
      const { shown, picks: own } = layer.route(x), picks = same ? called[l][t] ?? own : own;
      called[l][t] ??= own;
      return layer.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, original(experts.get(`${l}.${e}`)!, shown, s)])));
    });
  }
  return nextToken(from, xs, s, HEAD_STEP, mats);
}
const off = async (mats: Mats) => { const got = await logits(mats); return got.reduce((a, row, t) => a + relative(want.logits[t], row), 0) / got.length; };

test('the floor of GLM-5.2 is 9.2 GB packed once and 18.4 GB packed twice', () => {
  assert.equal((floorBytes(undefined, 1) / 1e9).toFixed(1), '9.2');
  assert.equal(floorBytes(undefined, 2), 2 * floorBytes(undefined, 1));
});

test('a second pass keeps what the first one missed', () => {
  const rows = 32, cols = 128, w = Float32Array.from({ length: rows * cols }, (_, i) => Math.sin(i * i) / 50), one = matrixBytes(rows, cols);
  const once = unpackMatrix(packPasses(w, rows, cols, 1), rows, cols), twice = packPasses(w, rows, cols, 2);
  const a = unpackMatrix(twice.subarray(0, one), rows, cols), b = unpackMatrix(twice.subarray(one), rows, cols);
  assert.deepEqual(a, once);
  const e1 = relative(w, once), e2 = relative(w, a.map((v, i) => v + b[i]));
  assert.ok(e1 > 0.03 && e1 < 0.12, `one pass is off by ${e1}`);
  assert.ok(e2 < e1 / 10, `two passes are off by ${e2}, one by ${e1}`);
});

test('the whole model says nearly the same with its floor packed, and closer with two passes than with one', async () => {
  assert.ok(await off(asPublished(from)) < 1e-4);
  const once = await off(packed(from, { passes: 1, shape: s })), twice = await off(packed(from, { shape: s }));

  assert.ok(once < 0.6, `one pass is off by ${once}`);
  assert.ok(twice < 0.08 && twice < once / 8, `two passes are off by ${twice}, one by ${once}`);
  (await logits(packed(from, { shape: s }))).forEach((row, t) => assert.ok(cosine(want.logits[t], row) > 0.98, `token ${t}`));
});

test('packing happens once: the next start reads the folder, and a damaged file is packed again', async () => {
  const seen: string[] = [], start = () => { seen.length = 0; return logits(packed(from, { dir, shape: s, onMatrix: (_, w) => seen.push(w) })); };
  const first = await start();
  assert.deepEqual([...new Set(seen)], ['model']);
  assert.ok(readdirSync(dir).every((f) => f.endsWith('.x2')) && readdirSync(dir).length === seen.length);
  assert.deepEqual(await start(), first);
  assert.deepEqual([...new Set(seen)], ['disk']);
  const hurt = join(dir, readdirSync(dir)[3]), bytes = readFileSync(hurt);
  bytes[5] ^= 1; writeFileSync(hurt, bytes);
  assert.deepEqual(await start(), first);
  assert.equal(seen.filter((w) => w === 'model').length, 1);
});

test('it refuses an input of the wrong length', async () => {
  const m = await packed(from, { shape: s })('model.layers.0.self_attn.q_a_proj.weight', s.qRank, s.hidden);
  assert.throws(() => m.times(new Float64Array(s.hidden - 1)), /takes 64 values, got 63/);
});
