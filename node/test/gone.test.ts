import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../src/real/arena.ts';
import { emptySeats, roomFrom, sameRoom } from '../src/real/gone.ts';
import { forward, generate, loadFloor, LocalExperts, seatCount, Session } from '../src/real/moe.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const N = seatCount(C), ids = [256, 72, 101, 108, 108, 111, 32, 119, 111, 114, 108, 100];
const count = (g: Uint8Array) => g.reduce((n, v) => n + v, 0);
const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), experts = new LocalExperts(a, C);
await experts.load(src, Array.from({ length: N }, (_, i) => i));

test('a seed empties the same seats every time, and a larger share adds to a smaller one', () => {
  const some = emptySeats(C, 0.25, 'x'), more = emptySeats(C, 0.5, 'x');
  assert.equal(count(some), 16);
  assert.equal(count(more), 32);
  assert.deepEqual(some, emptySeats(C, 0.25, 'x'));
  assert.notDeepEqual(some, emptySeats(C, 0.25, 'y'));
  assert.ok(some.every((v, i) => !v || more[i]));
});

test('a room with nobody missing gives the same bits as no room at all', async () => {
  const plain = await forward(a, f, new Session(C), ids, experts.call, true), same = await forward(a, f, new Session(C, new Uint8Array(N)), ids, experts.call, true);
  assert.deepEqual(same.after, plain.after);
  assert.deepEqual(same.routes, plain.routes);
});

test('an empty seat is never called, and the gate still calls as many experts', async () => {
  const gone = emptySeats(C, 0.5, 'half'), r = await forward(a, f, new Session(C, gone), ids, experts.call, true);
  for (const token of r.routes) for (const layer of token) {
    assert.equal(layer.seats.length, C.topK);
    assert.ok(layer.seats.every((s) => !gone[s]));
  }
  assert.notDeepEqual(r.after, (await forward(a, f, new Session(C), ids, experts.call, true)).after);
});

test('a layer with fewer experts than the gate wants uses the ones it has, and none at all is an error', async () => {
  const two = new Uint8Array(N).fill(1, 0, C.experts - 2), none = new Uint8Array(N).fill(1, 0, C.experts);
  const r = await forward(a, f, new Session(C, two), ids, experts.call);
  assert.deepEqual(r.routes[0][0].seats, [C.experts - 2, C.experts - 1]);
  assert.ok(Math.abs(r.routes[0][0].weights.reduce((x, y) => x + y, 0) - 1) < 1e-12);
  await assert.rejects(forward(a, f, new Session(C, none), ids, experts.call), /every seat is empty/);
  assert.throws(() => new Session(C, new Uint8Array(3)), /3 entries for 64 seats/);
});

test('the empty seats stay empty through a whole answer and in a copy of it', async () => {
  const gone = emptySeats(C, 0.25, 'talk'), o = { maxNew: 12, temperature: 0.7, topP: 0.9, seed: 's' }, seen: number[] = [];
  const r = await generate(a, f, ids, experts.call, o, (st) => { for (const t of st.routes) for (const l of t) seen.push(...l.seats); }, new Session(C, gone));
  assert.ok(seen.length > 0 && seen.every((s) => !gone[s]));
  assert.equal(r.session.copy(4).gone, gone);
  assert.deepEqual((await generate(a, f, ids, experts.call, o, undefined, new Session(C, gone))).tokens, r.tokens);
});

const mapOf = (gone: Uint8Array) => { const b = Buffer.alloc(Math.ceil(gone.length / 8)); gone.forEach((v, i) => { if (v) b[i >> 3] |= 1 << (i & 7); }); return b.toString('base64'); };

test("an asker's map is read bit for bit, and a room the gate can't work with is turned away", () => {
  const gone = emptySeats(C, 0.5, 'half');
  assert.deepEqual(roomFrom(C, mapOf(gone)), gone);
  assert.equal(roomFrom(C, mapOf(new Uint8Array(N))), undefined, 'nobody missing is the ordinary room');
  assert.throws(() => roomFrom(C, 'AAAA'), /64 seats/);
  assert.throws(() => roomFrom(C, 12), /64 seats/);
  assert.throws(() => roomFrom(C, mapOf(new Uint8Array(N).fill(1, C.experts, 2 * C.experts - 3))), /layer 2 keeps 3 experts and a word calls 4/);
  assert.ok(sameRoom(undefined, undefined) && sameRoom(gone, gone.slice()) && !sameRoom(gone, undefined) && !sameRoom(gone, emptySeats(C, 0.5, 'other')));
});

test('the live floor answers with seats empty, keeps those conversations apart, and leaves the call counts alone', async () => {
  const { floor, url, close } = await randomChamber();
  try {
    const ask = async (body: object) => {
      const res = await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'who is sitting here?', maxTokens: 8, seed: 's', ...body }) }), text = await res.text();
      return { status: res.status, text, events: text.split('\n\n').filter((b) => b.startsWith('event: ')).map((b) => ({ name: b.slice(7, b.indexOf('\n')), data: JSON.parse(b.slice(b.indexOf('data: ') + 6)) })) };
    };
    const print = (r: Awaited<ReturnType<typeof ask>>) => r.events.find((e) => e.name === 'done')!.data;
    const gone = emptySeats(C, 0.5, 'half'), full = print(await ask({})), counted = floor.status().seatCalls.total;
    const half = await ask({ empty: mapOf(gone) }), tokens = half.events.filter((e) => e.name === 'token');
    assert.ok(tokens.length > 0);
    for (const { data } of tokens) (data.e as number[][]).forEach((es, l) => es.forEach((e) => assert.ok(!gone[l * C.experts + e])));
    assert.notEqual(print(half).fingerprint, full.fingerprint);
    assert.equal(floor.status().seatCalls.total, counted);
    const again = print(await ask({ empty: mapOf(gone) }));
    assert.equal(again.fingerprint, print(half).fingerprint);
    assert.ok(again.reused > 0, 'the same room picks its conversation up again');
    assert.equal(print(await ask({})).fingerprint, full.fingerprint, 'and the full room answers as before');
    assert.equal((await ask({ empty: 'AAAA' })).status, 400);
  } finally { await close(); }
});

test.after(() => a.close());
