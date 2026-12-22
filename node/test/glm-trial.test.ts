import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { merkleRoot } from '../src/model/merkle.ts';
import { Checkpoint, PER } from '../src/glm/checkpoint.ts';
import { LAYER_3_ROOT } from '../src/glm/leaves.ts';
import { expertWeights, knownLeaf, randomInputs, tryExpert } from '../src/glm/trial.ts';

const SHAPE = { hidden: 128, inter: 64 }, SEAT = 300; // expert 44 of layer 4
const bf16 = (n: number, seed: number) => {
  const f = Float32Array.from(randomInputs(1, n, seed)[0], (v) => v * 0.02), u = new Uint32Array(f.buffer), out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) out.writeUInt16LE(u[i] >>> 16, i * 2);
  return out;
};
const values = (b: Buffer) => Float32Array.from({ length: b.length / 2 }, (_, i) => { const x = new DataView(new ArrayBuffer(4)); x.setUint32(0, b.readUInt16LE(i * 2) << 16); return x.getFloat32(0); });

const n = SHAPE.hidden * SHAPE.inter, name = (m: string) => `model.layers.4.mlp.experts.44.${m}_proj.weight`;
const raw = { gate: bf16(n, 1), up: bf16(n, 2), down: bf16(n, 3) };
const files: Record<string, Buffer> = {};
{
  let at = 0;
  const t: Record<string, unknown> = {}, parts: Buffer[] = [];
  for (const [m, b] of Object.entries(raw)) { t[name(m)] = { dtype: 'BF16', shape: m === 'down' ? [SHAPE.hidden, SHAPE.inter] : [SHAPE.inter, SHAPE.hidden], data_offsets: [at, at + b.length] }; at += b.length; parts.push(b); }
  const head = Buffer.from(JSON.stringify(t)), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(head.length));
  files['/a.safetensors'] = Buffer.concat([size, head, ...parts]);
  files['/model.safetensors.index.json'] = Buffer.from(JSON.stringify({ weight_map: Object.fromEntries(Object.keys(raw).map((m) => [name(m), 'a.safetensors'])) }));
}
let refuse = 0, sent = 0;
const server = createServer((q, r) => {
  const b = files[q.url!], range = /bytes=(\d+)-(\d+)/.exec(q.headers.range ?? '');
  if (refuse > 0) { refuse--; r.writeHead(503).end(); return; }
  if (!b) { r.writeHead(404).end(); return; }
  const out = range ? b.subarray(Number(range[1]), Number(range[2]) + 1) : b;
  sent += out.length;
  r.writeHead(range ? 206 : 200).end(out);
});
let base = '';
before(async () => { await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(() => server.close());

test('an expert is read out of the published files exactly, and nothing else is', async () => {
  sent = 0;
  const w = await expertWeights(new Checkpoint(base, 1), SEAT, SHAPE);
  assert.deepEqual(w.g, values(raw.gate));
  assert.deepEqual(w.u, values(raw.up));
  assert.deepEqual(w.d, values(raw.down));
  assert.equal(sent, files['/a.safetensors'].length + files['/model.safetensors.index.json'].length);
});

test('a server that is busy is asked again, and one that stays down is named', async () => {
  refuse = 2;
  assert.equal((await expertWeights(new Checkpoint(base, 1), SEAT, SHAPE)).g.length, n);
  refuse = 99;
  await assert.rejects(expertWeights(new Checkpoint(base, 1), SEAT, SHAPE), /could not read model\.safetensors\.index\.json: the server said 503/);
  refuse = 0;
});

test('a seat the model does not have is refused before anything is read', async () => {
  sent = 0;
  for (const bad of [-1, 19_200, 1.5, NaN]) await assert.rejects(expertWeights(new Checkpoint(base, 1), bad, SHAPE), /seats are 0-19199/);
  assert.equal(sent, 0);
});

test('a packed expert answers like the original and has the same print every time', async () => {
  const w = await expertWeights(new Checkpoint(base, 1), SEAT, SHAPE), a = tryExpert(w, SEAT, 4, SHAPE), b = tryExpert(w, SEAT, 2, SHAPE);
  assert.ok(a.cosine > 0.95, `cosine ${a.cosine}`);
  assert.deepEqual(a.leaf, b.leaf);
  assert.equal(a.known, null);
});

test('the prints that ship with the package are layer 3 of the model', () => {
  assert.equal(merkleRoot(Array.from({ length: PER }, (_, i) => knownLeaf(i)!)).toString('hex'), LAYER_3_ROOT);
  assert.equal(knownLeaf(PER), null);
});
