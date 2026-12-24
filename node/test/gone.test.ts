import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../src/real/arena.ts';
import { emptySeats } from '../src/real/gone.ts';
import { forward, generate, loadFloor, LocalExperts, seatCount, Session } from '../src/real/moe.ts';
import { C, Random } from './random-moe.ts';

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

test.after(() => a.close());
