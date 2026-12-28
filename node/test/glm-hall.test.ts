import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNative } from '../src/native.ts';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { SeatHall } from '../src/glm/hall.ts';
import { packExpert, type ExpertShape } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import { randomInputs } from '../src/glm/trial.ts';

const open: FloorThreads[] = [], crew = async (n: number, wide = 1024) => { const t = n === 1 ? FloorThreads.alone(wide) : await FloorThreads.open(n, wide); open.push(t); return t; };
const dir = mkdtempSync(join(tmpdir(), 'hall-')), native = buildNative(dir), compiled = async (n: number) => { const t = await FloorThreads.open(n, 1024, 0, native); open.push(t); return t; };
after(async () => { await Promise.all(open.map((t) => t.close())); rmSync(dir, { recursive: true, force: true }); });
const packed = (shape: ExpertShape, seat: number) => { const n = shape.hidden * shape.inter, [g, u, d] = randomInputs(3, n, seat + 1); return packExpert(Float32Array.from(g), Float32Array.from(u), Float32Array.from(d), shape); };
/** What a holder's machine sends for these seats. */
const holder = (shape: ExpertShape, blobs: Uint8Array[]) => { const rt = new GlmRuntime('a holder', shape); blobs.forEach((b, s) => rt.sit(s, b)); return (seats: number[], x: Float64Array) => seats.map((s) => decodeOutput(rt.answer([s], encodeInput(x))!, shape.hidden)); };
const vectors = (n: number, hidden: number, seed: number) => randomInputs(n, hidden, seed).map((v) => Float64Array.from(v));

test('a seat worked on by every thread answers with a holder\'s own bytes', async () => {
  for (const shape of [{ hidden: 256, inter: 192 }, { hidden: 64, inter: 128 }]) {
    const blobs = Array.from({ length: 6 }, (_, s) => packed(shape, s)), right = holder(shape, blobs), xs = vectors(4, shape.hidden, 9);
    for (const n of [1, 2, 5]) {
      const hall = new SeatHall(await crew(n), shape);
      blobs.forEach((b, s) => hall.room(s).set(b));
      for (const x of xs) assert.deepEqual(await hall.answer([5, 0, 3, 2], x), right([5, 0, 3, 2], x), `${n} threads`);
      assert.deepEqual(hall.served, { calls: 16, read: 0 });
    }
  }
});

test('questions that come together are answered together, each with its own answer', async () => {
  const shape = { hidden: 128, inter: 64 }, blobs = Array.from({ length: 8 }, (_, s) => packed(shape, s)), right = holder(shape, blobs);
  for (const n of [1, 3]) {
    const t = await crew(n), hall = new SeatHall(t, shape), rounds: number[] = [], real = t.seats.bind(t);
    t.seats = () => { rounds.push(1); real(); };
    blobs.forEach((b, s) => hall.room(s).set(b));
    // 300 at once is more than a round takes, and most of them ask the same seats.
    const xs = vectors(300, shape.hidden, 3), ask = (i: number) => [i % 8, (i * 5 + 1) % 8, 7].filter((s, k, all) => all.indexOf(s) === k);
    const got = await Promise.all(xs.map((x, i) => hall.answer(ask(i), x)));
    got.forEach((g, i) => assert.deepEqual(g, right(ask(i), xs[i]), `question ${i}`));
    assert.equal(rounds.length, 3);
  }
});

test('the compiled kernel gives a holder\'s own bytes too, for one question, for hundreds, and for numbers of any size', { skip: !native }, async () => {
  for (const shape of [{ hidden: 256, inter: 192 }, { hidden: 64, inter: 128 }]) {
    const blobs = Array.from({ length: 200 }, (_, s) => packed(shape, s % 9)), right = holder(shape, blobs), [x] = vectors(1, shape.hidden, 4), xs = vectors(300, shape.hidden, 3);
    for (const n of [1, 3]) {
      const hall = new SeatHall(await compiled(n), shape);
      blobs.forEach((b, s) => hall.room(s).set(b));
      assert.deepEqual(await hall.answer([5, 0, 3, 2], x), right([5, 0, 3, 2], x));
      for (const k of [0, 1e-30, 1e12]) { const v = x.map((e) => e * k); assert.deepEqual(await hall.answer([0, 7], v), right([0, 7], v), `times ${k}`); }
      await assert.rejects(hall.answer([0], x.map((e) => e * 1e30)), /not an answer/);
      // Some seats are asked by more than a product takes at once, and the round has more seats than one stretch.
      const ask = (i: number) => [i % 8, (i * 5 + 1) % 8, 7, 8 + ((i * 7) % 190)].filter((s, k, all) => all.indexOf(s) === k), got = await Promise.all(xs.map((v, i) => hall.answer(ask(i), v)));
      got.forEach((g, i) => assert.deepEqual(g, right(ask(i), xs[i]), `question ${i}`));
      assert.equal(hall.served.calls, 4 + 6 + 1 + xs.reduce((a, _, i) => a + ask(i).length, 0));
    }
  }
});

test('vectors of zeros, large and very small ones come out as they do from a holder, and one too large for either is refused', async () => {
  const shape = { hidden: 64, inter: 64 }, blobs = [packed(shape, 1)], right = holder(shape, blobs), hall = new SeatHall(await crew(2), shape);
  hall.room(0).set(blobs[0]);
  const [x] = vectors(1, 64, 4);
  for (const k of [0, 1e-30, 1e12]) { const v = x.map((e) => e * k); assert.deepEqual(await hall.answer([0], v), right([0], v), `times ${k}`); }
  const huge = x.map((e) => e * 1e30);
  assert.throws(() => right([0], huge), /not an answer/);
  await assert.rejects(hall.answer([0], huge), /not an answer/);
  assert.deepEqual(await hall.answer([0], x), right([0], x));
});

test('a seat that isn\'t there, a wrong vector and a closed hall are refused, and nobody else notices', async () => {
  const shape = { hidden: 64, inter: 64 }, blobs = [packed(shape, 1)], right = holder(shape, blobs), hall = new SeatHall(await crew(2), shape), [x] = vectors(1, 64, 4);
  hall.room(0).set(blobs[0]);
  const good = hall.answer([0], x);
  await assert.rejects(hall.answer([0, 4], x), /seat 4 is not in memory/);
  await assert.rejects(hall.answer([0], new Float64Array(32)), /takes 64 values, got 32/);
  assert.deepEqual(await good, right([0], x));
  const late = hall.answer([0], x);
  await Promise.all([assert.rejects(late, /closed/), hall.close()]);
  await assert.rejects(hall.answer([0], x), /closed/);
  const small = await crew(1, 64);
  assert.throws(() => new SeatHall(small, shape), /wider than/);
});

test('fewer chairs than seats: who is called sits down, who is worth least gets up, and the answers stay the same', async () => {
  for (const shape of [{ hidden: 256, inter: 192 }, { hidden: 64, inter: 128 }]) for (const t of [await crew(2), ...(native ? [await compiled(3)] : [])]) {
    const blobs = Array.from({ length: 24 }, (_, s) => packed(shape, s)), right = holder(shape, blobs), xs = vectors(60, shape.hidden, 5), read: number[] = [];
    const hall = new SeatHall(t, shape, { count: 9, layers: 1, per: 24, bring: async (seat, into) => { read.push(seat); await new Promise((r) => setTimeout(r, seat % 4)); into.set(blobs[seat]); } });
    assert.deepEqual(await hall.answer([1, 2, 3, 4], xs[0]), right([1, 2, 3, 4], xs[0])); assert.deepEqual(await hall.answer([5, 6, 7, 8], xs[1]), right([5, 6, 7, 8], xs[1])); await hall.answer([1, 9], xs[2]);
    assert.deepEqual(read, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // All nine chairs are taken. Seats 2, 3 and 4 were called once, longest ago; seat 1 again just now.
    await hall.answer([10, 11], xs[3]); await hall.answer([1, 4, 9], xs[4]); assert.deepEqual(read.slice(9), [10, 11]);
    await hall.answer([2], xs[5]); assert.deepEqual(read.slice(11), [2]); await hall.answer([4], xs[5]); assert.equal(read.length, 12);
    // Sixty questions at once want far more chairs than there are, some of them the same ones.
    const ask = (i: number) => [i % 24, (i * 5 + 1) % 24, (i * 7 + 3) % 24, 7].filter((s, k, all) => all.indexOf(s) === k), got = await Promise.all(xs.map((x, i) => hall.answer(ask(i), x)));
    got.forEach((g, i) => assert.deepEqual(g, right(ask(i), xs[i]), `question ${i}`));
    assert.equal(hall.served.read, read.length);
    await assert.rejects(hall.answer(Array.from({ length: 10 }, (_, s) => s), xs[0]), /10 seats asked at once and memory for 9/);
  }
});

test('a seat that cannot be read fails its own question, and is there when it is asked again', async () => {
  const shape = { hidden: 64, inter: 64 }, blobs = Array.from({ length: 6 }, (_, s) => packed(shape, s)), right = holder(shape, blobs), xs = vectors(8, 64, 2); let bad = true;
  const hall = new SeatHall(await crew(2), shape, { count: 3, layers: 1, per: 6, bring: async (seat, into) => { await new Promise((r) => setTimeout(r, seat === 4 ? 1 : 6)); if (seat === 4 && bad) { into.fill(0); throw new Error('the disk gave up'); } into.set(blobs[seat]); } });
  const all = await Promise.allSettled([hall.answer([0, 4], xs[0]), hall.answer([4], xs[1]), hall.answer([0, 1], xs[2]), hall.answer([2, 3, 5], xs[3]), hall.answer([1], xs[4])]);
  assert.deepEqual(all.map((a) => a.status), ['rejected', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  assert.deepEqual((all[2] as PromiseFulfilledResult<Float64Array[]>).value, right([0, 1], xs[2])); assert.deepEqual((all[3] as PromiseFulfilledResult<Float64Array[]>).value, right([2, 3, 5], xs[3]));
  bad = false; assert.deepEqual(await hall.answer([4, 0], xs[5]), right([4, 0], xs[5]));
  const late = [hall.answer([1, 2, 3], xs[6]), hall.answer([0, 4, 5], xs[7])].map((p) => assert.rejects(p, /closed/)); await hall.close(); await Promise.all(late);
});
