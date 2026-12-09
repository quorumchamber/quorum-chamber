// The weights root of a real checkpoint, read straight from its safetensors shards without loading a tensor into
// memory. Each seat's leaf hashes its expert's tensors in a fixed order (gate, up, down; within each, by name, so a
// weight comes before its scale), the same order as the toy model's blob, so one Merkle tree serves both.
import { createHash } from 'node:crypto';
import { type FileHandle, open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { merkleRoot } from './merkle.ts';

export type Tensor = { file: string; start: number; end: number; dtype: string; shape: number[] };
export type Shape = { layers: number; dense: number; experts: number };
export type LayoutEntry = { name: string; dtype: string; shape: number[]; bytes: number };

const PROJECTIONS = ['gate_proj', 'up_proj', 'down_proj'] as const;
const EXPERT = /^model\.layers\.(\d+)\.mlp\.experts\.(\d+)\.(.+)$/;
const CHUNK = 16 * 1024 * 1024;

/** One shard's tensor table. A tensor's bytes sit at `8 + headerLen + data_offsets`. */
export async function readHeader(path: string): Promise<Map<string, Tensor>> {
  const fh = await open(path, 'r');
  try {
    const len = Buffer.alloc(8);
    await fh.read(len, 0, 8, 0);
    const n = Number(len.readBigUInt64LE(0));
    if (n <= 0 || n > 100 * 1024 * 1024) throw new Error(`${path}: not a safetensors file`);
    const head = Buffer.alloc(n);
    await fh.read(head, 0, n, 8);
    const json = JSON.parse(head.toString('utf8')) as Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }>;
    const out = new Map<string, Tensor>();
    for (const [name, t] of Object.entries(json)) {
      if (name === '__metadata__') continue;
      out.set(name, { file: path, start: 8 + n + t.data_offsets[0], end: 8 + n + t.data_offsets[1], dtype: t.dtype, shape: t.shape });
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** Every routed expert's tensors across all shards, keyed `layer/expert`. Shared experts and routers are not seats. */
export async function indexCheckpoint(dir: string): Promise<{ experts: Map<string, Map<string, Tensor>>; files: number }> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.safetensors')).sort();
  if (files.length === 0) throw new Error(`no .safetensors files in ${dir}`);
  const experts = new Map<string, Map<string, Tensor>>();
  for (const f of files) {
    for (const [name, t] of await readHeader(join(dir, f))) {
      const m = EXPERT.exec(name);
      if (!m) continue;
      const key = `${m[1]}/${m[2]}`;
      if (!experts.has(key)) experts.set(key, new Map());
      experts.get(key)!.set(m[3], t);
    }
  }
  return { experts, files: files.length };
}

/** One expert's tensors in leaf order. A tensor under the expert that is not gate, up or down is an error: a root
 * that silently skipped it would not commit to the weights. */
export function expertTensors(experts: Map<string, Map<string, Tensor>>, layer: number, expert: number): { name: string; t: Tensor }[] {
  const mine = experts.get(`${layer}/${expert}`);
  if (!mine || mine.size === 0) throw new Error(`no tensors for layer ${layer} expert ${expert}`);
  const names = [...mine.keys()];
  const stray = names.filter((n) => !PROJECTIONS.some((p) => n.startsWith(`${p}.`)));
  if (stray.length) throw new Error(`layer ${layer} expert ${expert} has tensors outside gate/up/down: ${stray.join(', ')}`);
  const out: { name: string; t: Tensor }[] = [];
  for (const p of PROJECTIONS) {
    const part = names.filter((n) => n.startsWith(`${p}.`)).sort();
    if (part.length === 0) throw new Error(`layer ${layer} expert ${expert} has no ${p}`);
    for (const n of part) out.push({ name: n, t: mine.get(n)! });
  }
  return out;
}

export type RootResult = { root: Buffer; leaves: Buffer[]; expertBytes: number; layout: LayoutEntry[] };

/** The root over every seat in seat order: seat `s` is expert `s % experts` of layer `dense + floor(s / experts)`.
 * Every expert must have the same tensors, dtypes and byte sizes as seat 0. */
export async function checkpointRoot(experts: Map<string, Map<string, Tensor>>, shape: Shape, onSeat?: (seat: number, total: number) => void): Promise<RootResult> {
  const total = (shape.layers - shape.dense) * shape.experts;
  const layout: LayoutEntry[] = expertTensors(experts, shape.dense, 0).map(({ name, t }) => ({ name, dtype: t.dtype, shape: t.shape, bytes: t.end - t.start }));
  const expertBytes = layout.reduce((a, b) => a + b.bytes, 0);
  const handles = new Map<string, FileHandle>();
  const buf = Buffer.alloc(CHUNK);
  const seatNo = Buffer.alloc(4);
  const leaves: Buffer[] = [];
  try {
    for (let seat = 0; seat < total; seat++) {
      const layer = shape.dense + Math.floor(seat / shape.experts);
      const parts = expertTensors(experts, layer, seat % shape.experts);
      const same = parts.length === layout.length && parts.every((p, k) => p.name === layout[k].name && p.t.dtype === layout[k].dtype && p.t.end - p.t.start === layout[k].bytes);
      if (!same) throw new Error(`seat ${seat} (layer ${layer}, expert ${seat % shape.experts}) does not have the same tensors as seat 0`);
      seatNo.writeUInt32LE(seat);
      const h = createHash('sha256').update('quorum/expert/1').update(seatNo);
      for (const { t } of parts) {
        let fh = handles.get(t.file);
        if (!fh) handles.set(t.file, (fh = await open(t.file, 'r')));
        for (let at = t.start; at < t.end; ) {
          const n = Math.min(buf.length, t.end - at);
          const { bytesRead } = await fh.read(buf, 0, n, at);
          if (bytesRead !== n) throw new Error(`${t.file}: short read at ${at}`);
          h.update(buf.subarray(0, n));
          at += n;
        }
      }
      leaves.push(h.digest());
      onSeat?.(seat, total);
    }
  } finally {
    for (const fh of handles.values()) await fh.close();
  }
  return { root: merkleRoot(leaves), leaves, expertBytes, layout };
}

/** The shape a checkpoint's config.json declares, in the field names GLM MoE configs use. */
export async function configShape(dir: string): Promise<{ layers: number; dense: number; experts: number; topK: number; hidden: number }> {
  const c = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')) as Record<string, number>;
  return { layers: c.num_hidden_layers, dense: c.first_k_dense_replace, experts: c.n_routed_experts, topK: c.num_experts_per_tok, hidden: c.hidden_size };
}
