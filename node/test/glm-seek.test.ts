// Reading far: a word looks at the few earlier ones GLM-5.2's index picks for it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { Ahead } from '../src/ahead.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FLASH_FLOOR, FloorLayer, GLM_FLOOR, GLM_INDEX, embed, glmUpTo, goOn, nextToken, reading, type FloorShape, type Reading } from '../src/glm/floor.ts';
import { LiveGlm, READ, tokenBytes } from '../src/glm/live.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import { Index, best, keepsIndex, type IndexShape, type Picked } from '../src/glm/seek.ts';
import { original, type Weights } from '../src/glm/trial.ts';
import { signer } from '../src/keys.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { serveFiles } from './published.ts';

// The small random model of glm-floor.test.ts, its index set to 12 words of 60, and what numpy makes of that (devtools/glm-index.py).
const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('far.json').toString()) as { index: IndexShape; tokens: number[]; picked: number[][][]; logits: number[][]; without: number }, plain = (JSON.parse(at('expected.json').toString()) as { shape: FloorShape }).shape;
const s: FloorShape = { ...plain, index: want.index };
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

const room = (n = want.tokens.length) => layers.map((l) => reading(s, n, l.layer));
/** Words through every layer; `saw` hears where each layer looked. */
function through(xs: Float64Array[], pasts: Reading[], saw: (layer: number, picked: Picked) => void = () => {}) {
  const picked: Picked = xs.map(() => null);
  for (const layer of layers) {
    xs = layer.attend(xs, pasts[layer.layer], undefined, picked).map((x) => {
      const { shown, picks } = layer.route(x);
      return layer.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, original(experts.get(`${layer.layer}.${e}`)!, shown, s)])));
    });
    saw(layer.layer, [...picked]);
  }
  return xs;
}
const near = (got: ArrayLike<number>, exp: number[], what: string) => exp.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 5e-4, `${what} ${i}: ${got[i]} is not ${v}`));

test('a word looks where the published index says, and the layers after it look there too', async () => {
  const { keep } = want.index, seen: Picked[] = [], xs = through(await embed(from, want.tokens, s), room(), (_, p) => seen.push(p));
  want.picked.forEach((rows, k) => rows.forEach((row, t) => { if (t >= keep) assert.deepEqual([...seen[2 * k][t]!], row, `index ${k}, word ${t}`); else assert.equal(seen[2 * k][t], null); }));
  assert.deepEqual(seen[1], seen[0], 'layer 1 has no index of its own');
  (await nextToken(from, xs, s, 40)).forEach((row, t) => near(row, want.logits[t], `word ${t}, logit`));
  assert.ok(want.without > 1, 'looking at everything would have said something else');
});

test('word by word, in pieces, and on from another\'s start it says the same', async () => {
  const xs = await embed(from, want.tokens, s), last = want.logits.at(-1)!;
  for (const piece of [1, 7, 50]) {
    const pasts = room();
    let out: Float64Array[] = [];
    for (let i = 0; i < xs.length; i += piece) out = through(xs.slice(i, i + piece), pasts);
    near((await nextToken(from, [out.at(-1)!], s))[0], last, `pieces of ${piece}, logit`);
    // Ten words taken back, others written over them, then those taken back too.
    pasts.forEach((p) => { p.count = 45; });
    through(xs.slice(0, 9), pasts);
    const more = pasts.map((p, l) => goOn(s, p, 80, 45, false, l));
    near((await nextToken(from, [through(xs.slice(45), more).at(-1)!], s))[0], last, 'gone on, logit');
  }
});

test('a layer without an index refuses to look far on its own', async () => {
  const xs = await embed(from, want.tokens, s);
  assert.throws(() => layers[1].attend(xs, reading(s, 60, 1)), /the index of one before it/);
  assert.equal(layers[1].attend(xs.slice(0, 12), reading(s, 60, 1)).length, 12);
});

test('a conversation on such a floor goes on as if it were read again from the top, also after wrong guesses', async () => {
  const shape = { hidden: s.hidden, inter: s.inter }, seats = [...Array((s.layers - s.dense) * s.experts).keys()];
  const blobs = seats.map((i) => { const { g, u, d } = experts.get(`${s.dense + Math.floor(i / s.experts)}.${i % s.experts}`)!; return packExpert(g, u, d, shape); }), tree = merkleTree(blobs.map((b, i) => leafHash(i, b)));
  const all = await GlmRuntime.load({ name: 'tiny', root: tree.root, seats, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape }), live = await LiveGlm.open(from, { shape: s }), key = Keypair.generate();
  const pool = () => live.pool({ tab: key.publicKey, sign: signer(key.secretKey), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [], spare: async (ids, x) => ids.map((i) => decodeOutput(all.answer([i], encodeInput(x))!, s.hidden)) });
  const prompt = [...want.tokens, ...want.tokens.map((t) => (t + 1) % 96)], n = 14, plainly = [...prompt];
  assert.ok(prompt.length > READ);
  for (let i = 0; i < n; i++) plainly.push((await live.say(plainly, 1, pool())).tokens[0]);
  assert.deepEqual((await live.say(prompt, n, pool())).tokens, plainly.slice(prompt.length));
  const begun = await live.begin(prompt.slice(0, 70), pool());
  assert.deepEqual((await live.say(prompt, n, pool(), undefined, [], begun)).tokens, plainly.slice(prompt.length));
  // Guesses that are right, wrong at once, or wrong after a few.
  const ahead = new Ahead(6); let k = 0;
  ahead.guess = (said, left) => { const right = plainly.slice(said.length, said.length + Math.min(left, 6)); return k++ % 3 ? right.map((t, i) => (i === k % 4 ? (t + 1) % 96 : t)) : right; };
  assert.deepEqual((await live.say(prompt, n, pool(), undefined, [], begun, ahead)).tokens, plainly.slice(prompt.length));
});

test('the best few of many, the earlier one of two alike', () => {
  let v = 5;
  const noise = (n: number, steps: number) => Float64Array.from({ length: n }, () => ((v = (Math.imul(v ^ (v >>> 15), 2246822507) + 0x9e3779b9) >>> 0) % steps) / steps - 0.3);
  for (const n of [1, 5, 13, 100, 999]) for (const steps of [1, 2, 7, 1e9]) for (const keep of [1, 4, 12, 98]) {
    const all = noise(n + 3, steps), right = [...all.subarray(0, n).entries()].sort(([i, a], [j, b]) => b - a || i - j).slice(0, keep).map(([i]) => i).sort((a, b) => a - b);
    assert.deepEqual([...best(all, n, keep)], right, `${keep} of ${n}, ${steps} steps`);
  }
  assert.deepEqual([...best(Float64Array.from({ length: 50 }, (_, i) => i), 50, 3)], [47, 48, 49]);
  assert.deepEqual([...best(Float64Array.from({ length: 50 }, (_, i) => -i), 50, 3)], [0, 1, 2]);
});

test('GLM-5.2\'s own index: 21 layers have one, 512 bytes a word, and only a floor that reads far takes it along', () => {
  const far = glmUpTo(32768), full = Array.from({ length: 78 }, (_, l) => l).filter((l) => keepsIndex(far, l));
  assert.deepEqual(full, [0, 1, 2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74]); // indexer_types of its config.json
  assert.ok(keepsIndex(far, 78), 'its guesser has one too');
  assert.equal(tokenBytes(far) - tokenBytes(), 21 * 512);
  assert.equal(glmUpTo(2048).index, undefined); assert.equal(tokenBytes(glmUpTo(2048)), tokenBytes(GLM_FLOOR));
  assert.ok(!keepsIndex(FLASH_FLOOR, 0));
  assert.throws(() => new Index(GLM_INDEX, 8).put(8, new Float64Array(128), new Float32Array(128), new Float32Array(128), new Float64Array(64)), /room for 8 words/);
});
