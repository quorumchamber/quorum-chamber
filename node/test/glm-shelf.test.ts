import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, encodeInput } from '../src/glm/runtime.ts';
import { SeatShelf, glmSeats, keepSeat, seatFile, type ShelfOptions } from '../src/glm/shelf.ts';
import { randomInputs, type Weights } from '../src/glm/trial.ts';
import { SHAPE, floats, published } from './published.ts';

const ALL = [0, 1, 2, 3, 4];
let model: Awaited<ReturnType<typeof published>>, packed: Buffer[], prints: Buffer, root: Buffer;
before(async () => {
  model = await published(ALL);
  packed = ALL.map((s) => { const r = model.raw.get(s)!; return packExpert(floats(r.gate), floats(r.up), floats(r.down), SHAPE); });
  const leaves = packed.map((b, s) => leafHash(s, b));
  prints = Buffer.concat(leaves); root = merkleRoot(leaves);
});
after(() => model.close());

const open = (seats: number[], dir = mkdtempSync(join(tmpdir(), 'quorum-shelf-')), more: Partial<ShelfOptions<Weights>> = {}) => {
  const log: string[] = [], shelf = new SeatShelf({ dir, make: glmSeats(new Checkpoint(model.base, 1), SHAPE), prints, root, seats, onSeat: (s, from) => log.push(`${s} ${from}`), ...more });
  return { dir, log, sit: () => GlmRuntime.load({ name: 'GLM-5.2', root, seats, fetch: shelf.seat, shape: SHAPE }), shelf };
};

test('a machine with nothing on disk packs its own seats from the published files, and answers with them', async () => {
  const { dir, log, sit } = open([4, 0, 2]), rt = await sit();
  assert.deepEqual(log, ['4 model', '0 model', '2 model']);
  assert.deepEqual(rt.seats, [4, 0, 2]);
  assert.deepEqual(readdirSync(dir).sort(), ['0.q4', '2.q4', '4.q4']);
  assert.deepEqual(readFileSync(seatFile(dir, 2)), packed[2]);
  assert.ok(rt.answer([2, 4], encodeInput(randomInputs(1, SHAPE.hidden)[0])));
});

test('the second start reads the disk and asks the network for nothing', async () => {
  const first = open([1, 3]);
  await first.sit();
  model.seen.bytes = 0;
  const again = open([1, 3], first.dir);
  await again.sit();
  assert.deepEqual(again.log, ['1 disk', '3 disk']);
  assert.equal(model.seen.bytes, 0);
});

test('a damaged, shortened or swapped file is packed again, never served', async () => {
  const { dir, log, sit } = open([0, 1, 2]), bad = Buffer.from(packed[0]);
  bad[7] ^= 1;
  keepSeat(dir, 0, bad); keepSeat(dir, 1, packed[1].subarray(0, 100)); keepSeat(dir, 2, packed[3]);
  await sit();
  assert.deepEqual(log, ['0 model', '1 model', '2 model']);
  for (const s of [0, 1, 2]) assert.deepEqual(readFileSync(seatFile(dir, s)), packed[s]);
});

test('a list of prints that is not the one on chain is refused before any seat is read', () => {
  const other = Buffer.from(prints); other[40] ^= 1;
  assert.throws(() => open([0], undefined, { prints: other }), /does not add up to the root on chain/);
  assert.throws(() => open([0], undefined, { prints: prints.subarray(0, 70) }), /cut short/);
  assert.throws(() => open([0], undefined, { prints: new Uint8Array() }), /cut short/);
});

test('a published file that does not pack to the seat on chain is not kept', async () => {
  const wrong = await published([10]), { dir, sit } = open([2], undefined, { make: glmSeats(new Checkpoint(wrong.base, 1), SHAPE) });
  await assert.rejects(sit(), /the model has no/);
  const swapped = packed.map((_, s) => leafHash(s, packed[(s + 1) % 5])), list = Buffer.concat(swapped), top = merkleRoot(swapped);
  const lied = open([2], dir, { prints: list, root: top });
  await assert.rejects(GlmRuntime.load({ name: 'GLM-5.2', root: top, seats: [2], fetch: lied.shelf.seat, shape: SHAPE }), /not the seat on chain, so it was not kept/);
  assert.deepEqual(readdirSync(dir), []);
  await wrong.close();
});

test('a half-written file from an earlier stop is ignored', async () => {
  const { dir, log, sit } = open([1]);
  writeFileSync(`${seatFile(dir, 1)}.part`, packed[1].subarray(0, 50));
  await sit();
  assert.deepEqual(log, ['1 model']);
  assert.deepEqual(readdirSync(dir), ['1.q4']);
});

test('a seat past the end of the model is named', async () => {
  await assert.rejects(open([9]).sit(), /the model has seats 0-4, not 9/);
});
