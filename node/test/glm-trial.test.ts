import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { merkleRoot } from '../src/model/merkle.ts';
import { Checkpoint, PER } from '../src/glm/checkpoint.ts';
import { LAYER_3_ROOT } from '../src/glm/leaves.ts';
import { expertWeights, knownLeaf, tryExpert } from '../src/glm/trial.ts';
import { SHAPE, floats, published } from './published.ts';

const SEAT = 300; // expert 44 of layer 4
let model: Awaited<ReturnType<typeof published>>;
before(async () => { model = await published([SEAT]); });
after(() => model.close());
const from = () => new Checkpoint(model.base, 1);

test('an expert is read out of the published files exactly, and nothing else is', async () => {
  model.seen.bytes = 0;
  const w = await expertWeights(from(), SEAT, SHAPE), raw = model.raw.get(SEAT)!;
  assert.deepEqual([w.g, w.u, w.d], [floats(raw.gate), floats(raw.up), floats(raw.down)]);
  assert.equal(model.seen.bytes, model.total);
});

test('a server that is busy is asked again, and one that stays down is named', async () => {
  model.seen.refuse = 2;
  assert.equal((await expertWeights(from(), SEAT, SHAPE)).g.length, SHAPE.hidden * SHAPE.inter);
  model.seen.refuse = 99;
  await assert.rejects(expertWeights(from(), SEAT, SHAPE), /could not read model\.safetensors\.index\.json: the server said 503/);
  model.seen.refuse = 0;
});

test('a seat the model does not have is refused before anything is read', async () => {
  model.seen.bytes = 0;
  for (const bad of [-1, 19_200, 1.5, NaN]) await assert.rejects(expertWeights(from(), bad, SHAPE), /seats are 0-19199/);
  assert.equal(model.seen.bytes, 0);
});

test('a packed expert answers like the original and has the same print every time', async () => {
  const w = await expertWeights(from(), SEAT, SHAPE), a = tryExpert(w, SEAT, 4, SHAPE), b = tryExpert(w, SEAT, 2, SHAPE);
  assert.ok(a.cosine > 0.95, `cosine ${a.cosine}`);
  assert.deepEqual(a.leaf, b.leaf);
  assert.equal(a.known, null);
});

test('the prints that ship with the package are layer 3 of the model', () => {
  assert.equal(merkleRoot(Array.from({ length: PER }, (_, i) => knownLeaf(i)!)).toString('hex'), LAYER_3_ROOT);
  assert.equal(knownLeaf(PER), null);
});

test('a site that sends its readers to a store is asked for each file once, and again when the store turns them away', async () => {
  const seen = { desk: 0, store: 0, stale: 0 }, { createServer } = await import('node:http');
  let ticket = 1;
  const site = createServer(async (q, r) => {
    const u = new URL(q.url!, 'http://site'), at = u.pathname.replace('/store', '');
    if (at === u.pathname) { if (at.endsWith('.safetensors')) seen.desk++; r.writeHead(302, { location: `/store${at}?ticket=${ticket}` }).end(); return; }
    if (u.searchParams.get('ticket') !== `${ticket}`) { seen.stale++; r.writeHead(403).end(); return; }
    seen.store++;
    const a = await fetch(`${model.base}${at}`, { headers: q.headers.range ? { range: q.headers.range } : {} });
    r.writeHead(a.status).end(Buffer.from(await a.arrayBuffer()));
  });
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
  try {
    const c = new Checkpoint(`http://127.0.0.1:${(site.address() as { port: number }).port}`, 1), direct = await expertWeights(from(), SEAT, SHAPE);
    assert.deepEqual(await expertWeights(c, SEAT, SHAPE), direct);
    assert.deepEqual(await expertWeights(c, SEAT, SHAPE), direct);
    assert.equal(seen.desk, 1);
    assert.ok(seen.store >= 8);
    ticket++;
    assert.deepEqual(await expertWeights(c, SEAT, SHAPE), direct);
    assert.ok(seen.stale >= 1 && seen.stale <= 3 && seen.desk <= 4, JSON.stringify(seen));
    const before = seen.desk;
    await expertWeights(c, SEAT, SHAPE);
    assert.equal(seen.desk, before);
  } finally { site.closeAllConnections(); site.close(); }
});
