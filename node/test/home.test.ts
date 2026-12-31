// A floor at home: its own weights on the asker's machine, the live floor's seats, and only rows of numbers between them.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { HOME_ROWS, HomeGate, KeptSource, askHome, floorExperts, homeCall } from '../src/real/home.ts';
import { LocalExperts, chatIds, generate, loadFloor, seatCount } from '../src/real/moe.ts';
import { HELPFUL } from '../src/real/ofUs.ts';
import type { TensorSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { encodeCall } from '../src/real/wire.ts';
import { C, Random, randomChamber } from './random-moe.ts';

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(() => room.close());

test('an answer worked out at home through the live floor is the answer of a floor holding every seat itself', async () => {
  const src = new Random(), a = new Arena(), floor = await loadFloor(a, src, C), own = new LocalExperts(a, C);
  await own.load(src, [...Array(seatCount(C)).keys()]);
  const tok = new Tokenizer(await src.readJson('tokenizer.json')), q = 'why is the sky blue';
  const ids = chatIds(tok, C, [{ role: 'system', content: HELPFUL }, { role: 'user', content: q }]);
  const alone = await generate(a, floor, ids, own.call, { maxNew: 20, temperature: 0.7, topP: 0.9, seed: 'home', chunk: HOME_ROWS });
  const seen: string[] = [];
  const home = await askHome({ question: q, floor: room.url, c: C, source: src, maxNew: 20, out: { event: (name) => seen.push(name) } });
  assert.equal(home.fingerprint, alone.fingerprint);
  assert.deepEqual(home.tokens, alone.tokens);
  assert.ok(home.traffic.calls >= C.layers * 2 && home.traffic.up > 0 && home.traffic.down > 0);
  assert.deepEqual([seen[0], seen[1], seen.at(-1)], ['start', 'prefill', 'done']);
  assert.equal(seen.filter((s) => s === 'token').length, home.tokens.length);
});

test('more tokens than one call takes go in windows, and come back in job order', async () => {
  const src = new Random(), a = new Arena(), own = new LocalExperts(a, C), layer = 1;
  await own.load(src, [...Array(C.experts).keys()].map((e) => layer * C.experts + e));
  const xs = Array.from({ length: HOME_ROWS + 9 }, (_, k) => Array.from({ length: C.hidden }, (_, i) => Math.sin(k * 7 + i * 0.3)));
  const x = quantBatch(xs, C.hidden), jobs = xs.flatMap((_, tok) => [0, 5].map((e) => ({ seat: layer * C.experts + ((tok + e) % C.experts), tok })));
  const far = await floorExperts(room.url, C)(layer, x, jobs), near = await own.call(layer, x, jobs);
  assert.deepEqual(far.map((f) => [...f]), near.map((f) => [...f]));
});

test('the floor takes only a call a floor would make: one layer, that layer’s seats, a window of tokens', async () => {
  const x = quantBatch([new Array(C.hidden).fill(0.5)], C.hidden);
  const call = (layer: number, jobs: { seat: number; tok: number }[], t = x) => () => homeCall(encodeCall(layer, t, jobs), C);
  assert.throws(call(C.layers, [{ seat: 0, tok: 0 }]), /no layer/);
  assert.throws(call(1, [{ seat: 0, tok: 0 }]), /not in layer 1/);
  assert.throws(call(0, Array.from({ length: C.topK + 1 }, (_, e) => ({ seat: e, tok: 0 }))), /seats for each token/);
  assert.throws(call(0, [{ seat: 0, tok: 0 }], quantBatch(Array.from({ length: HOME_ROWS + 1 }, () => new Array(C.hidden).fill(0.1)), C.hidden)), /at most 64 tokens/);
  assert.doesNotThrow(call(0, [{ seat: 1, tok: 0 }]));
  const res = await fetch(`${room.url}/v1/experts`, { method: 'POST', body: Uint8Array.from(encodeCall(1, x, [{ seat: 0, tok: 0 }])) });
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as { error: string }).error, /not in layer 1/);
  const ok = await fetch(`${room.url}/v1/experts`, { method: 'POST', body: Uint8Array.from(encodeCall(1, x, [{ seat: C.experts + 2, tok: 0 }])) });
  assert.equal(ok.status, 200);
  assert.equal((await ok.arrayBuffer()).byteLength, C.hidden * 4);
});

test('one address has two calls under way at most, and every address together a few', () => {
  const g = new HomeGate(3, 2), a1 = g.enter('a'), a2 = g.enter('a');
  assert.ok(a1 && a2);
  assert.equal(g.enter('a'), null);
  const b1 = g.enter('b');
  assert.ok(b1);
  assert.equal(g.enter('c'), null, 'three under way in all');
  a1!();
  a1!();
  assert.ok(g.enter('c'), 'a call that ended makes room once, however often it says so');
  assert.equal(g.enter('a'), null);
});

test('the floor’s weights are read from the network once, then from the folder they were kept in', async () => {
  let reads = 0;
  const src = new Random(), counting: TensorSource = { label: 'counting', info: (n) => src.info(n), read: (n) => { reads++; return src.read(n); }, readJson: (f) => src.readJson(f) };
  const dir = mkdtempSync(join(tmpdir(), 'quorum-kept-'));
  try {
    const first = await new KeptSource(counting, dir).read('model.norm.weight');
    assert.equal(reads, 1);
    const again = await new KeptSource(counting, dir).read('model.norm.weight');
    assert.equal(reads, 1);
    assert.deepEqual(again, first);
    assert.deepEqual(await new KeptSource(counting, dir).readJson('tokenizer.json'), await src.readJson('tokenizer.json'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
