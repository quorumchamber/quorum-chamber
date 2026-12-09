import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { checkpointRoot, configShape, expertTensors, indexCheckpoint } from '../src/model/weights.ts';

const shape = { layers: 4, dense: 1, experts: 3 };
const seats = (shape.layers - shape.dense) * shape.experts;

const bytesOf = (name: string, n: number) => {
  const b = Buffer.alloc(n);
  let x = 0;
  for (const c of name) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  for (let i = 0; i < n; i++) b[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24;
  return b;
};

function writeShard(path: string, tensors: [string, string, number[], Buffer][]) {
  const header: Record<string, unknown> = { __metadata__: { format: 'pt' } };
  let off = 0;
  for (const [name, dtype, shp, data] of tensors) {
    header[name] = { dtype, shape: shp, data_offsets: [off, off + data.length] };
    off += data.length;
  }
  let json = JSON.stringify(header);
  json += ' '.repeat((8 - (json.length % 8)) % 8);
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  writeFileSync(path, Buffer.concat([len, Buffer.from(json), ...tensors.map((t) => t[3])]));
}

const expertParts = (layer: number, expert: number): [string, string, number[], Buffer][] => {
  const p = `model.layers.${layer}.mlp.experts.${expert}.`;
  return [
    [`${p}down_proj.weight`, 'F8_E4M3', [4, 6], bytesOf(`${p}down`, 24)],
    [`${p}gate_proj.weight_scale_inv`, 'F32', [1], bytesOf(`${p}gs`, 4)],
    [`${p}gate_proj.weight`, 'F8_E4M3', [6, 4], bytesOf(`${p}gate`, 24)],
    [`${p}up_proj.weight`, 'F8_E4M3', [6, 4], bytesOf(`${p}up`, 24)],
  ];
};

function checkpoint(edit?: (tensors: [string, string, number[], Buffer][]) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-ckpt-'));
  const all: [string, string, number[], Buffer][] = [
    ['model.embed_tokens.weight', 'BF16', [8, 4], bytesOf('embed', 64)],
    ['model.layers.0.mlp.gate_proj.weight', 'BF16', [6, 4], bytesOf('dense', 48)],
  ];
  for (let l = shape.dense; l < shape.layers; l++) {
    all.push([`model.layers.${l}.mlp.gate.weight`, 'BF16', [3, 4], bytesOf(`router${l}`, 24)]);
    all.push([`model.layers.${l}.mlp.shared_experts.up_proj.weight`, 'BF16', [6, 4], bytesOf(`shared${l}`, 48)]);
    for (let e = 0; e < shape.experts; e++) all.push(...expertParts(l, e));
  }
  edit?.(all);
  const half = Math.ceil(all.length / 2);
  writeShard(join(dir, 'model-00001-of-00002.safetensors'), all.slice(0, half));
  writeShard(join(dir, 'model-00002-of-00002.safetensors'), all.slice(half));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ num_hidden_layers: 4, first_k_dense_replace: 1, n_routed_experts: 3, num_experts_per_tok: 2, hidden_size: 4 }));
  return dir;
}

test('the checkpoint root hashes each expert gate, up, down in seat order, across shards', async () => {
  const dir = checkpoint();
  try {
    assert.deepEqual(await configShape(dir), { layers: 4, dense: 1, experts: 3, topK: 2, hidden: 4 });
    const { experts, files } = await indexCheckpoint(dir);
    assert.equal(files, 2);
    assert.equal(experts.size, seats, 'shared experts and routers are not seats');
    const r = await checkpointRoot(experts, shape);
    const expected = [...Array(seats).keys()].map((s) => {
      const layer = shape.dense + Math.floor(s / shape.experts);
      const p = `model.layers.${layer}.mlp.experts.${s % shape.experts}.`;
      return leafHash(s, Buffer.concat([bytesOf(`${p}gate`, 24), bytesOf(`${p}gs`, 4), bytesOf(`${p}up`, 24), bytesOf(`${p}down`, 24)]));
    });
    assert.equal(r.leaves.length, seats);
    assert.deepEqual(r.leaves, expected);
    assert.deepEqual(r.root, merkleRoot(expected));
    assert.equal(r.expertBytes, 76);
    assert.deepEqual(r.layout.map((t) => t.name), ['gate_proj.weight', 'gate_proj.weight_scale_inv', 'up_proj.weight', 'down_proj.weight']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a checkpoint with a missing, stray or odd-sized expert tensor gives no root', async () => {
  const missing = checkpoint((all) => all.splice(all.findIndex(([n]) => n === 'model.layers.2.mlp.experts.1.up_proj.weight'), 1));
  const stray = checkpoint((all) => all.push(['model.layers.3.mlp.experts.0.bias', 'F32', [1], bytesOf('bias', 4)]));
  const odd = checkpoint((all) => {
    const i = all.findIndex(([n]) => n === 'model.layers.3.mlp.experts.2.down_proj.weight');
    all[i] = [all[i][0], all[i][1], [4, 8], bytesOf('wide', 32)];
  });
  try {
    await assert.rejects(async () => checkpointRoot((await indexCheckpoint(missing)).experts, shape), /has no up_proj/);
    await assert.rejects(async () => checkpointRoot((await indexCheckpoint(stray)).experts, shape), /outside gate\/up\/down: bias/);
    await assert.rejects(async () => checkpointRoot((await indexCheckpoint(odd)).experts, shape), /seat 8 .* does not have the same tensors/);
    const { experts } = await indexCheckpoint(stray);
    assert.equal(expertTensors(experts, 1, 0).length, 4);
  } finally {
    for (const d of [missing, stray, odd]) rmSync(d, { recursive: true, force: true });
  }
});
