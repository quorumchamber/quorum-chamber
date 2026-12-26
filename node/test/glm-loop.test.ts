import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FloorLayer, GLM54_FLOOR, GLM_FLOOR, LapGate, embed, glmUpTo, keeps, nextToken, reading, way, type FloorShape, type Reading } from '../src/glm/floor.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { LiveGlm, tokenBytes } from '../src/glm/live.ts';
import { widest } from '../src/glm/packed.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import type { IndexShape, Picked } from '../src/glm/seek.ts';
import { original, type Weights } from '../src/glm/trial.ts';
import { serveFiles } from './published.ts';

// A random model with GLM-5.4's architecture, and what the published code answers with it (devtools/glm-loop-tiny.py): 2
// layers, 3 walked twice, 1 more, and a second lap that sees only its own last 3 words.
const at = (f: string) => readFileSync(new URL(`fixtures/glm-loop-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[]; after: { layer: number; last: number[] }[]; calls: { layer: number; last: number[] }[]; logits: number[][] };
const s = want.shape, stops = way(s), experts = new Map<string, Weights>();
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint, layers: FloorLayer[], gates: LapGate[];
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
  layers = await Promise.all(Array.from({ length: s.layers }, (_, i) => FloorLayer.read(from, i, s)));
  gates = await Promise.all([0, 1].map((lap) => LapGate.read(from, lap, s)));
  for (let l = s.dense; l < s.layers; l++) for (let e = 0; e < s.experts; e++) {
    const n = (m: string) => `model.layers.${l}.mlp.experts.${e}.${m}_proj.weight`;
    experts.set(`${l}.${e}`, { g: await from.matrix(n('gate'), s.inter, s.hidden), u: await from.matrix(n('up'), s.inter, s.hidden), d: await from.matrix(n('down'), s.hidden, s.inter) });
  }
});
after(() => site.close());

const near = (got: ArrayLike<number>, exp: ArrayLike<number>, within: number, what: string) => Array.from(exp).forEach((v, i) => assert.ok(Math.abs(got[i] - v) < within, `${what} ${i}: ${got[i]} is not ${v}`));
/** The whole way with the published experts. `seen` is told what leaves every layer and which experts were asked. */
function walk(xs: Float64Array[], pasts: Reading[], shape = s, seen: (stop: number, xs: Float64Array[], asked: number[]) => void = () => {}) {
  let came = xs;
  for (const [i, { layer, first, opens, closes }] of way(shape).entries()) {
    if (opens) came = xs;
    let asked: number[] = [];
    xs = layers[layer].attend(xs, pasts[i], first === undefined ? undefined : pasts[first]).map((x) => {
      const { shown, picks } = layers[layer].route(x);
      asked = [...(picks?.keys() ?? [])].sort((a, b) => a - b);
      return layers[layer].finish(x, shown, picks, new Map(asked.map((e) => [e, original(experts.get(`${layer}.${e}`)!, shown, s)])));
    });
    seen(i, xs, asked);
    if (closes !== undefined) xs = xs.map((x, t) => gates[closes].close(came[t], x));
  }
  return xs;
}
const pasts = () => stops.map(() => reading(s, want.tokens.length));

test('the middle layers are walked twice, and every layer, call and word is the published code\'s', async () => {
  assert.deepEqual(stops.map((v) => v.layer), [0, 1, 2, 3, 4, 2, 3, 4, 5]);
  assert.deepEqual(want.after.map((v) => v.layer), stops.map((v) => v.layer));
  const calls: { layer: number; last: number[] }[] = [];
  const xs = walk(await embed(from, want.tokens, s), pasts(), s, (i, out, asked) => {
    near(out.at(-1)!, want.after[i].last, 3e-4, `stop ${i} value`);
    if (asked.length) calls.push({ layer: stops[i].layer, last: asked });
  });
  assert.deepEqual(calls, want.calls);
  const got = await nextToken(from, xs, s, 40);
  want.logits.forEach((row, t) => near(got[t], row, 1e-3, `token ${t} logit`));
});

test('one token at a time it comes to the same', async () => {
  const start = await embed(from, want.tokens, s), whole = walk(start, pasts()).at(-1)!, slow = pasts();
  let last: Float64Array[] = [];
  for (const x of start) last = walk([x], slow);
  near(last[0], whole, 1e-9, 'value');
});

test('what the second lap is allowed to see matters', async () => {
  const start = await embed(from, want.tokens, s), right = walk(start, pasts()).at(-1)!;
  const off = (shape: FloorShape) => { const kept = layers; layers = kept.map((l) => Object.assign(Object.create(Object.getPrototypeOf(l)), l, { s: shape })); try { const y = walk(start, pasts(), shape).at(-1)!; return Math.max(...y.map((v, i) => Math.abs(v - right[i]))); } finally { layers = kept; } };
  assert.equal(off(s), 0);
  assert.ok(off({ ...s, loop: { ...s.loop!, window: 4 } }) > 3e-3, 'a window one word wider');
  assert.ok(off({ ...s, innerEps: 1e-6 }) > 3e-3, 'GLM-5.2\'s small epsilon');
});

test('it answers over seats, asking the looped layers\' seats twice', async () => {
  const shape = { hidden: s.hidden, inter: s.inter }, rt = new GlmRuntime('tiny', shape), session = Keypair.generate();
  for (const [k, { g, u, d }] of experts) { const [l, e] = k.split('.').map(Number); rt.sit((l - s.dense) * s.experts + e, packExpert(g, u, d, shape)); }
  const open = () => LiveGlm.open(from, { shape: s });
  const say = async (live: LiveGlm, n: number, begun = 0) => {
    const pool = live.pool({ tab: session.publicKey, sign: signer(session.secretKey), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [], spare: async (seats: number[], x: ArrayLike<number>) => seats.map((v) => decodeOutput(rt.answer([v], encodeInput(x))!, s.hidden)) } as never);
    const out: { next: number; calls: { layer: number; seats: number[] }[] }[] = [];
    await live.say(want.tokens, n, pool, (t) => { out.push(t); }, [], begun ? await live.begin(want.tokens.slice(0, begun), pool) : undefined);
    return out;
  };
  const live = await open(), said = await say(live, 6);
  assert.deepEqual(said[1].calls.map((c) => c.layer), [1, 2, 3, 4, 2, 3, 4, 5]);
  assert.ok(said[1].calls.every((c) => c.seats.length === s.called));
  const words = said.map((v) => v.next);
  assert.deepEqual((await say(live, 6, 5)).map((v) => v.next), words, 'going on from words read before');
});

// The same model, its index set to 12 words of 60, and what numpy makes of that (devtools/glm-index.py): the second lap looks where the first one did.
test('far into a conversation both laps look where the first one\'s index says, and it says what the published lines say', async () => {
  const far = JSON.parse(at('far.json').toString()) as { index: IndexShape; tokens: number[]; picked: number[][][]; logits: number[][]; without: number }, shape: FloorShape = { ...s, index: far.index }, on = way(shape);
  const deep = await Promise.all(Array.from({ length: s.layers }, (_, i) => FloorLayer.read(from, i, shape))), seen = new Map<number, Picked>();
  const go = (xs: Float64Array[], pasts: Reading[]) => {
    const picked: Picked = xs.map(() => null), looked: Picked[] = [];
    let came = xs;
    for (const [i, { layer, first, opens, closes }] of on.entries()) {
      if (opens) came = xs;
      xs = deep[layer].attend(xs, pasts[i], first === undefined ? undefined : pasts[first], first === undefined ? picked : [...looked[first]]).map((x) => {
        const { shown, picks } = deep[layer].route(x);
        return deep[layer].finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, original(experts.get(`${layer}.${e}`)!, shown, s)])));
      });
      if (first === undefined) seen.set(layer, (looked[i] = [...picked]));
      if (closes !== undefined) xs = xs.map((x, t) => gates[closes].close(came[t], x));
    }
    return xs;
  };
  const room = () => on.map((stop) => reading(shape, 60, keeps(stop))), start = await embed(from, far.tokens, s), whole = go(start, room());
  far.picked.forEach((rows, k) => rows.forEach((row, t) => { if (t >= far.index.keep) assert.deepEqual([...seen.get(2 * k)![t]!], row, `index ${k}, word ${t}`); }));
  (await nextToken(from, whole, s, 40)).forEach((row, t) => near(row, far.logits[t], 1e-3, `word ${t} logit`));
  assert.ok(far.without > 1, 'looking at everything would have said something else');
  const slow = room();
  let last: Float64Array[] = [];
  for (const x of start) last = go([x], slow);
  near(last[0], whole.at(-1)!, 1e-9, 'one at a time, value');

  // And the server's own way through the layers.
  const rt = new GlmRuntime('tiny', { hidden: s.hidden, inter: s.inter }), key = Keypair.generate(), live = await LiveGlm.open(from, { shape });
  for (const [k, { g, u, d }] of experts) { const [l, e] = k.split('.').map(Number); rt.sit((l - s.dense) * s.experts + e, packExpert(g, u, d, { hidden: s.hidden, inter: s.inter })); }
  const pool = () => live.pool({ tab: key.publicKey, sign: signer(key.secretKey), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [], spare: async (seats, x) => seats.map((v) => decodeOutput(rt.answer([v], encodeInput(x))!, s.hidden)) });
  const said = [...far.tokens];
  for (let i = 0; i < 6; i++) said.push((await live.say(said, 1, pool())).tokens[0]);
  assert.deepEqual((await live.say(far.tokens, 6, pool())).tokens, said.slice(60));
  assert.deepEqual((await live.say(far.tokens, 6, pool(), undefined, [], await live.begin(far.tokens.slice(0, 40), pool()))).tokens, said.slice(60));
  assert.equal(said[60], far.logits.at(-1)!.indexOf(Math.max(...far.logits.at(-1)!)), 'packed or not, the same first word');
});

test('GLM-5.4 at its real size: 106 stops, 824 calls a word, on GLM-5.2\'s floor', () => {
  const calls = (v: FloorShape) => way(v).filter((p) => p.layer >= v.dense).length * v.called;
  assert.equal(way(GLM54_FLOOR).length, 106); assert.equal(calls(GLM54_FLOOR), 824); assert.equal(calls(GLM_FLOOR), 600);
  assert.equal(new Set(way(GLM54_FLOOR).map((p) => p.layer)).size, 78);
  assert.equal(tokenBytes(GLM54_FLOOR) / tokenBytes(GLM_FLOOR), 106 / 78);
  assert.equal(tokenBytes(glmUpTo(32768, GLM54_FLOOR)) - tokenBytes(GLM54_FLOOR), 21 * 512, 'an index is kept once, not once a lap');
});
