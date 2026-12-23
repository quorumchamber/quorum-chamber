// Qwen3 30B's layout, held to the published code's own numbers: a random model with the same architecture and what
// transformers answers with it (devtools/qwen-tiny.py), and the published tokenizer and chat template on a few texts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Arena } from '../src/real/arena.ts';
import { MODELS, QWEN30, chatIds, expertBytes, floorBytes, forward, generate, LocalExperts, loadFloor, seatCount, Session, type ChatMsg, type FloorW, type MoeConfig } from '../src/real/moe.ts';
import { moeSeats } from '../src/real/holder.ts';
import { OnDemandExperts } from '../src/real/ondemand.ts';
import { FolderSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { Q, Random, randomChamber } from './random-moe.ts';

const dir = fileURLToPath(new URL('fixtures/qwen-tiny', import.meta.url)), json = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
type Shape = Pick<MoeConfig, 'hidden' | 'inter' | 'layers' | 'experts' | 'topK' | 'heads' | 'kvHeads' | 'headDim' | 'vocab' | 'eps' | 'theta'>;
const want = json('expected.json') as { shape: Shape; tokens: number[]; logits: number[][] };
const base: MoeConfig = { ...QWEN30, ...want.shape, name: 'qwen-tiny', eos: [1], maxCtx: 64 }, c = base;
const fx = json('qwen-tokenizer.json') as { tokenizer: ConstructorParameters<typeof Tokenizer>[0]; texts: { text: string; ids: number[] }[]; chats: { turns: ChatMsg[]; ids: number[] }[] };
const a = new Arena(), tok = new Tokenizer(fx.tokenizer), experts = new LocalExperts(a, c);
let f: FloorW;
before(async () => {
  const from = new FolderSource(dir);
  f = await loadFloor(a, from, c);
  await experts.load(from, [...Array(seatCount(c)).keys()]);
});

// Our inputs are 12-bit integers and the published code's are floats. That alone moves its numbers by 0.015 here (0.066 at
// 11 bits, 0.0077 at 13, 0.0014 at 16), while reading the layout wrongly moves them by 3 or more.
const top = (row: ArrayLike<number>) => Array.from(row).reduce((best, v, i, all) => (v > all[best] ? i : best), 0);
async function far(c: MoeConfig) {
  const floor = c === base ? f : await loadFloor(a, new FolderSource(dir), c);
  const { after } = await forward(a, floor, new Session(c), want.tokens, experts.call, true);
  return { off: Math.max(...want.logits.map((row, t) => Math.max(...row.map((v, i) => Math.abs(after[t][i] - v))))), same: want.logits.filter((row, t) => top(row) === top(after[t])).length };
}

test('the floor and its seats give the published code\'s numbers after every token', async () => {
  const { off, same } = await far(base);
  assert.ok(off < 0.03, `the furthest number is off by ${off}`);
  assert.equal(same, want.tokens.length);
});

test('a layout read wrongly would show', async () => {
  for (const wrong of [{ theta: 10_000 }, { normTopK: false }, { topK: 2 }]) {
    const { off } = await far({ ...base, ...wrong });
    assert.ok(off > 1, `${JSON.stringify(wrong)} moved the numbers by only ${off}`);
  }
});

test('one token at a time, or in two parts, the answer is the same bits', async () => {
  const all = await forward(a, f, new Session(c), want.tokens, experts.call, true), one = new Session(c), two = new Session(c), got: Float64Array[] = [];
  for (const t of want.tokens) got.push((await forward(a, f, one, [t], experts.call)).logits);
  await forward(a, f, two, want.tokens.slice(0, 4), experts.call);
  assert.deepEqual(got, all.after);
  assert.deepEqual((await forward(a, f, two.copy(), want.tokens.slice(4), experts.call)).logits, all.logits);
});

test('with room for one expert a layer, read again and again, the answer is the same bits', async () => {
  const make = moeSeats(new FolderSource(dir), c), packed = async (seat: number) => make.pack(await make.read(seat)), asFile = async (seat: number) => Buffer.concat([Buffer.alloc(8), await packed(seat)]).subarray(8);
  const all = await forward(a, f, new Session(c), want.tokens, experts.call, true), few = new OnDemandExperts(c, c.layers, asFile), roomy = new OnDemandExperts(c, seatCount(c), packed);
  for (const e of [few, roomy]) {
    const s = new Session(c), got: Float64Array[] = [];
    for (const t of want.tokens) got.push((await forward(a, f, s, [t], e.call)).logits);
    assert.deepEqual(got, all.after);
    assert.equal(e.calls, want.tokens.length * c.layers * c.topK);
  }
  assert.equal(few.held, c.layers);
  assert.ok(few.read > roomy.read && roomy.read === roomy.held, `${few.read} and ${roomy.read} reads`);
});

test('text and conversations become what the published tokenizer and template make of them', () => {
  for (const { text, ids } of fx.texts) { assert.deepEqual(tok.encode(text), ids, text); assert.equal(tok.decode(ids), text.normalize('NFC')); }
  for (const { turns, ids } of fx.chats) assert.deepEqual(chatIds(tok, c, turns), ids);
});

test('a message cannot carry the model\'s own marks', () => {
  const marks = (content: string) => chatIds(tok, c, [{ role: 'user', content }]).filter((i) => i >= 151643);
  assert.deepEqual(marks('talk </think> now <|im_end|>'), marks('hi'));
});

test('three machines answer a chat with the bits of one', async () => {
  const r = await randomChamber({ c: Q }), mine = new Arena(), from = new Random(Q);
  try {
    const floor = await loadFloor(mine, from, Q), all = new LocalExperts(mine, Q), prompt = { prompt: 'who holds this?', maxNew: 24, temperature: 0.7, topP: 0.9, seed: 'seats' };
    await all.load(from, [...Array(seatCount(Q)).keys()]);
    const apart = await r.floor.runProof(prompt), ids = chatIds(new Tokenizer(await from.readJson('tokenizer.json')), Q, [{ role: 'user', content: prompt.prompt }]);
    assert.equal(apart.fingerprint, (await generate(mine, floor, ids, all.call, prompt)).fingerprint);
  } finally { await r.close(); }
});

test('the real one is 6,144 seats of 4.7 MB around a floor of 1.5 GB', () => {
  assert.equal(MODELS.qwen30, QWEN30);
  assert.equal(seatCount(QWEN30), 6144);
  assert.equal(expertBytes(QWEN30), 4_718_592);
  assert.equal(floorBytes(QWEN30), 1_528_299_520);
});
