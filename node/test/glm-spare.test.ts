import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import { keepSeat, seatFile } from '../src/glm/shelf.ts';
import { SpareSeats, type SpareOptions } from '../src/glm/spare.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { SHAPE, floats, published } from './published.ts';

const ALL = [0, 1, 2, 3, 4, 5, 6, 7], one = seatBytes(SHAPE), [x, z] = randomInputs(2, SHAPE.hidden);
let model: Awaited<ReturnType<typeof published>>, packed: Buffer[], prints: Buffer, root: Buffer;
const dirs: string[] = [], open: SpareSeats[] = [];
before(async () => {
  model = await published(ALL);
  packed = ALL.map((s) => { const r = model.raw.get(s)!; return packExpert(floats(r.gate), floats(r.up), floats(r.down), SHAPE); });
  const leaves = packed.map((b, s) => leafHash(s, b));
  prints = Buffer.concat(leaves); root = merkleRoot(leaves);
});
after(async () => { await Promise.all(open.map((s) => s.close())); model.close(); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

const spare = (more: Partial<SpareOptions> = {}, onDisk = ALL) => {
  const dir = mkdtempSync(join(tmpdir(), 'spare-')); dirs.push(dir);
  for (const s of onDisk) keepSeat(dir, s, packed[s]);
  const it = new SpareSeats({ dir, prints, root, room: 8 * one, shape: SHAPE, base: model.base, ...more }); open.push(it);
  return { it, dir };
};
/** What a holder's machine sends for these seats. */
const holder = (seats: number[], v: Float64Array) => {
  const rt = new GlmRuntime('GLM-5.2', SHAPE);
  return seats.map((s) => { rt.sit(s, packed[s]); return decodeOutput(rt.answer([s], encodeInput(v))!, SHAPE.hidden); });
};

test('a spare seat answers with a holder\'s own bytes, in the order asked, whatever the number of threads', async () => {
  const seats = [6, 1, 4, 3, 0];
  for (const threads of [1, 3]) assert.deepEqual(await spare({ threads }).it.answer(seats, x), holder(seats, x));
});

test('seats used lately stay in memory, and one taking another\'s place answers as itself', async () => {
  const { it } = spare({ room: 3 * one });
  await it.answer([0, 1, 2], x);
  assert.deepEqual(it.served, { calls: 3, read: 3 });
  await it.answer([2, 0], z);
  assert.equal(it.served.read, 3);
  assert.deepEqual(await it.answer([5], x), holder([5], x));
  await it.answer([0, 2], x);
  assert.equal(it.served.read, 4, 'seat 1 was used longest ago, so 5 took its place');
  assert.deepEqual(await it.answer([1, 2, 5], z), holder([1, 2, 5], z));
  assert.equal(it.served.read, 6);
});

test('many questions at once each get their own answer', async () => {
  const { it } = spare({ threads: 2, room: 4 * one }), vs = randomInputs(12, SHAPE.hidden, 3);
  const got = await Promise.all(vs.map((v, i) => it.answer([i % 8, (i * 3 + 1) % 8], v)));
  got.forEach((g, i) => assert.deepEqual(g, holder([i % 8, (i * 3 + 1) % 8], vs[i])));
});

test('a seat missing or damaged on disk is made again from the published model', async () => {
  const { it, dir } = spare({}, [0, 1]), bytes = readFileSync(seatFile(dir, 1));
  bytes[9] ^= 4; writeFileSync(seatFile(dir, 1), bytes);
  assert.deepEqual(await it.answer([1, 2], x), holder([1, 2], x));
  assert.deepEqual(readFileSync(seatFile(dir, 1)), packed[1]);
  assert.deepEqual(readdirSync(dir).sort(), ['0.q4', '1.q4', '2.q4']);
});

test('it can put every seat on disk before the first question', async () => {
  const { it, dir } = spare({ threads: 3 }, [4]), done: number[] = [];
  await it.fill(ALL, (n) => done.push(n));
  assert.deepEqual(done, ALL.map((i) => i + 1));
  for (const i of ALL) assert.deepEqual(readFileSync(seatFile(dir, i)), packed[i]);
  assert.deepEqual(it.served, { calls: 0, read: 0 });
  await assert.rejects(it.fill([99]), /not 99/);
});

test('without prints it makes them and refuses to answer', async () => {
  const { it } = spare({ prints: undefined, root: undefined }, []), got: [number, string][] = [];
  await it.make([3, 1], (seat, print) => got.push([seat, Buffer.from(print).toString('hex')]));
  assert.deepEqual(got.sort(([a], [b]) => a - b), [1, 3].map((s) => [s, prints.subarray(s * 32, s * 32 + 32).toString('hex')]));
  await assert.rejects(it.answer([1], x), /no prints yet/);
});

test('a thread that could not start says why, whenever it is asked', async () => {
  const wrong = Buffer.from(prints);
  wrong[3] ^= 1;
  const { it } = spare({ prints: wrong });
  await assert.rejects(it.answer([0], x), /does not add up/);
  await assert.rejects(it.answer([0], x), /does not add up/);
  await assert.rejects(it.fill([0]), /does not add up/);
});

test('what cannot be answered is an error, and the next question still works', async () => {
  const { it } = spare();
  await assert.rejects(it.answer([ALL.length], x), /the model has seats 0-7, not 8/);
  assert.deepEqual(await it.answer([3], x), holder([3], x));
  assert.throws(() => new SpareSeats({ dir: '', prints, root, room: one, threads: 2, shape: SHAPE }), /room for a seat each/);
  await it.close();
  await assert.rejects(it.answer([3], x), /closed/);
});
