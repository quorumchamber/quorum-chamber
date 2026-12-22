import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { encodeInput } from '../src/glm/runtime.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { TOY } from '../src/model/toy.ts';
import { openSeats, type OpenOptions } from '../src/seat/open.ts';
import { SHAPE, floats, published, serveFiles } from './published.ts';

const ALL = [0, 1, 2, 3];
let files: Awaited<ReturnType<typeof published>>, site: Awaited<ReturnType<typeof serveFiles>>, prints: Buffer, model: OpenOptions['model'];
before(async () => {
  files = await published(ALL);
  const leaves = ALL.map((s) => { const r = files.raw.get(s)!; return leafHash(s, packExpert(floats(r.gate), floats(r.up), floats(r.down), SHAPE)); });
  prints = Buffer.concat(leaves);
  site = await serveFiles({ '/prints': prints, '/other': Buffer.concat([...leaves].reverse()), '/short': prints.subarray(32) });
  model = { name: 'GLM-5.2', weightsRoot: merkleRoot(leaves), layers: 5, denseLayers: 3, experts: 2, expertBytes: seatBytes(SHAPE) };
});
after(async () => { await files.close(); await site.close(); });

const open = (more: Partial<OpenOptions> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-open-')), log: string[] = [];
  return { dir, log, run: () => openSeats({ model, seats: [3, 1], dir, memory: 1e9, log: (l) => log.push(l), source: new Checkpoint(files.base, 1), printsUrl: `${site.base}/prints`, shape: SHAPE, ...more }) };
};

test('a holder starts with an empty folder and ends up serving seats that match the chain', async () => {
  const { dir, log, run } = open(), rt = await run();
  assert.equal(rt.name, 'GLM-5.2');
  assert.deepEqual(rt.seats, [3, 1]);
  assert.deepEqual(log, ['seat 3: read and packed, matches the chain (1 of 2)', 'seat 1: read and packed, matches the chain (2 of 2)']);
  assert.deepEqual(readFileSync(join(dir, 'prints')), prints);
  assert.ok(rt.answer([1], encodeInput(randomInputs(1, SHAPE.hidden)[0])));
  const before = [files.seen.bytes, site.seen.bytes];
  log.length = 0;
  await run();
  assert.deepEqual(log, ['seat 3: already here, matches the chain (1 of 2)', 'seat 1: already here, matches the chain (2 of 2)']);
  assert.deepEqual([files.seen.bytes, site.seen.bytes], before, 'the second start must not read anything again');
});

test('a spoiled list on disk is replaced, and a wrong one from the site is refused and not kept', async () => {
  const good = open();
  writeFileSync(join(good.dir, 'prints'), Buffer.alloc(128));
  await good.run();
  assert.deepEqual(readFileSync(join(good.dir, 'prints')), prints);
  for (const [path, said] of [['other', /does not add up to the root on chain/], ['short', /is 96 bytes, not 128/], ['nowhere', /said 404/]] as const) {
    const bad = open({ printsUrl: `${site.base}/${path}` });
    await assert.rejects(bad.run, said);
    assert.equal(existsSync(join(bad.dir, 'prints')), false);
  }
});

test('more seats than the machine has room for are refused before anything is read', async () => {
  const read = files.seen.bytes;
  await assert.rejects(open({ memory: 2 * seatBytes(SHAPE) }).run, /2 seats take .* 1 fit/);
  assert.equal(files.seen.bytes, read);
});

test('a model of another shape is refused, and the toy chamber still opens', async () => {
  await assert.rejects(open({ model: { ...model, expertBytes: model.expertBytes + 1 } }).run, /can't serve GLM-5.2/);
  await assert.rejects(open({ model: { ...model, name: 'someone' } }).run, /can't serve someone/);
  const toy = await open({ model: { name: TOY.name, weightsRoot: Buffer.alloc(32), layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, expertBytes: 1 }, seats: [0, 5] }).run();
  assert.deepEqual([toy.name, toy.seats], [TOY.name, [0, 5]]);
});
