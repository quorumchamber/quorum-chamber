// GLM-4.7-Flash: GLM-5.2's architecture at a size people can hold between them. The numbers to match are the published code's
// (devtools/glm-flash-tiny.py), for a random model of the same make.
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { FLASH, chatTokens, type Turn } from '../src/glm/chat.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FLASH_FLOOR, FloorLayer, embed, expertOf, nextToken, type FloorShape } from '../src/glm/floor.ts';
import { openGlm } from '../src/glm/machine.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { withTable } from '../src/glm/table.ts';
import { expertWeights, original } from '../src/glm/trial.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { openSeats, seatFolder } from '../src/seat/open.ts';
import { serveFiles } from './published.ts';

const at = (f: string) => readFileSync(new URL(`fixtures/glm-flash-tiny/${f}`, import.meta.url));
const want = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[]; after_layer: number[][]; logits: number[][] }, s = want.shape;
let site: Awaited<ReturnType<typeof serveFiles>>, from: Checkpoint;
const dir = mkdtempSync(join(tmpdir(), 'glm-flash-'));
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  from = new Checkpoint(site.base, 1);
});
after(() => { site.close(); rmSync(dir, { recursive: true, force: true }); });
const near = (got: ArrayLike<number>, exp: number[], within: number, what: string) => exp.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < within, `${what} ${i}: ${got[i]} is not ${v}`));

test('the floor and its seats give the published code\'s answer for every word', async () => {
  let xs = await embed(from, want.tokens, s);
  for (let l = 0; l < s.layers; l++) {
    const layer = await FloorLayer.read(from, l, s), told = layer.attend(xs).map((x) => ({ x, ...layer.route(x) }));
    xs = await Promise.all(told.map(async ({ x, shown, picks }) => {
      assert.equal(picks?.size, l < s.dense ? undefined : s.called);
      const answers = await Promise.all([...(picks?.keys() ?? [])].map(async (e) => [e, original(await expertWeights(from, (l - s.dense) * s.experts + e, expertOf(s)), shown, s)] as const));
      return layer.finish(x, shown, picks, new Map(answers));
    }));
    if (want.after_layer[l]) near(xs.at(-1)!, want.after_layer[l], 2e-4, `layer ${l} value`);
  }
  const got = await nextToken(from, xs, s, 40);
  want.logits.forEach((row, t) => near(got[t], row, 5e-4, `word ${t} logit`));
});

test('its 2,944 seats are 5 MB each, and a word asks 184 of them', () => {
  const { layers, dense, experts, called } = FLASH_FLOOR, e = expertOf(FLASH_FLOOR);
  assert.equal((layers - dense) * experts, 2_944);
  assert.equal((layers - dense) * called, 184);
  assert.equal(seatBytes(e), 5_033_984);
  assert.deepEqual(e, { hidden: 2048, inter: 1536, first: 1, per: 64, layers: 46 });
});

test('a seat is found under its own model\'s names', async () => {
  const last = (s.layers - s.dense) * s.experts - 1, w = await expertWeights(from, last, expertOf(s));
  assert.deepEqual(w.g, await from.matrix(`model.layers.${s.layers - 1}.mlp.experts.${s.experts - 1}.gate_proj.weight`, s.inter, s.hidden));
  await assert.rejects(expertWeights(from, last + 1, expertOf(s)), new RegExp(`seats are 0-${last}`));
});

test('the word table is copied once, read from disk after that, and copied again when the file is damaged', async () => {
  const file = join(dir, 'words'), name = 'model.embed_tokens.weight', right = await from.rows(name, 0, s.vocab, s.vocab, s.hidden);
  const one = await withTable(from, file, s);
  assert.deepEqual(await one.rows(name, 0, s.vocab, s.vocab, s.hidden), right);
  one.close();
  let seen = site.seen.bytes;
  const two = await withTable(from, file, s);
  assert.deepEqual(await two.rows(name, 7, 9, s.vocab, s.hidden), right.slice(7 * s.hidden, 9 * s.hidden));
  assert.equal(site.seen.bytes, seen);
  two.close();
  const other = openSync(file, 'r');
  two.close();
  assert.equal(readSync(other, Buffer.alloc(8)), 8, 'closing twice closed another file');
  closeSync(other);
  await assert.rejects(two.rows(name, 0, 1, s.vocab, s.hidden), /closed/);
  for (const spoil of [() => { const b = readFileSync(file); b[100] ^= 1; writeFileSync(file, b); }, () => appendFileSync(file, 'x'), () => writeFileSync(file, readFileSync(file).subarray(0, 500))]) {
    spoil(); seen = site.seen.bytes;
    const again = await withTable(from, file, s);
    assert.ok(site.seen.bytes > seen);
    assert.deepEqual(await again.rows(name, 0, s.vocab, s.vocab, s.hidden), right);
    again.close();
  }
});

test('from an empty disk it packs itself, makes its prints and answers in OpenAI\'s format', async () => {
  const marks = ['[gMASK]', '<sop>', '<|system|>', '<|user|>', '<|assistant|>'], words = { encode: (t: string) => [t === '</think>' ? 95 : 90 + marks.indexOf(t)], encodeText: (t: string) => [...t].map((c) => c.charCodeAt(0) % 90), stream: () => (i: number) => String.fromCharCode(33 + i) };
  const m = await openGlm({ dir: join(dir, 'all'), room: 24 * seatBytes(expertOf(s)), threads: 2, source: from, shape: s, words, stops: [], speech: FLASH });
  try {
    const url = await m.server.listen(), r = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'GLM-4.7-Flash', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }) });
    const got = (await r.json()) as { model: string; choices: { message: { content: string } }[] };
    assert.equal(got.model, 'GLM-4.7-Flash');
    assert.equal(got.choices[0].message.content.length, 5);
    assert.deepEqual([m.server.status().model, m.server.status().seats], ['GLM-4.7-Flash', 24]);
    // With a function to call, the model reads it written in its template.
    const tools = [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }], messages = [{ role: 'user', content: 'Oslo?' }];
    const t = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'GLM-4.7-Flash', max_tokens: 4, messages, tools, tool_choice: { type: 'function', function: { name: 'get_weather' } } }) });
    const call = (await t.json()) as { error: { message: string; param: string } };
    assert.deepEqual([t.status, call.error.param], [400, 'messages'], 'this made-up model reads 64 words at most');
    assert.match(call.error.message, new RegExp(`^that is ${chatTokens(words, messages as Turn[], FLASH, tools).length} tokens`));
  } finally { await m.close(); }
});

test('a holder\'s machine reads its seats out of the published files, and they are the ones on chain', async () => {
  const e = expertOf(s), total = e.layers! * e.per!, leaves = await Promise.all(Array.from({ length: total }, async (_, seat) => { const w = await expertWeights(from, seat, e); return leafHash(seat, packExpert(w.g, w.u, w.d, e)); }));
  const list = await serveFiles({ '/prints': Buffer.concat(leaves) }), folder = join(dir, seatFolder(FLASH.name)), log: string[] = [];
  const model = { name: FLASH.name, weightsRoot: merkleRoot(leaves), layers: s.layers, denseLayers: s.dense, experts: s.experts, expertBytes: seatBytes(e) };
  try {
    const open = (more = {}) => openSeats({ model, seats: [1, total - 1], dir: folder, memory: 1e9, source: from, shape: e, printsUrl: `${list.base}/prints`, log: (l) => log.push(l), ...more });
    const rt = await open();
    assert.deepEqual([rt.name, rt.seats, log.length], [FLASH.name, [1, total - 1], 2]);
    await assert.rejects(open({ model: { ...model, name: 'GLM-9' } }), /this version can't serve GLM-9/);
  } finally { list.close(); }
  assert.notEqual(seatFolder(FLASH.name), seatFolder('GLM-5.2'), 'two models never share a folder: both have a seat 1');
});
