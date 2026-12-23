// A small stand-in for the published checkpoint: the same file layout, over HTTP, with a few tiny experts in it.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FIRST, PER } from '../src/glm/checkpoint.ts';
import { randomInputs } from '../src/glm/trial.ts';

export const SHAPE = { hidden: 128, inter: 64 };
const bf16 = (seed: number, n: number) => {
  const f = Float32Array.from(randomInputs(1, n, seed)[0], (v) => v * 0.02), u = new Uint32Array(f.buffer), out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) out.writeUInt16LE(u[i] >>> 16, i * 2);
  return out;
};
export const floats = (b: Buffer) => { const v = new DataView(new ArrayBuffer(4)); return Float32Array.from({ length: b.length / 2 }, (_, i) => { v.setUint32(0, b.readUInt16LE(i * 2) << 16); return v.getFloat32(0); }); };

export async function published(seats: number[], shape = SHAPE) {
  const n = shape.hidden * shape.inter;
  const raw = new Map(seats.map((s) => [s, { gate: bf16(s * 3 + 1, n), up: bf16(s * 3 + 2, n), down: bf16(s * 3 + 3, n) }]));
  const table: Record<string, unknown> = {}, parts: Buffer[] = [], where: Record<string, string> = {};
  let at = 0;
  for (const [s, m] of raw) for (const [k, b] of Object.entries(m)) {
    const name = `model.layers.${FIRST + Math.floor(s / PER)}.mlp.experts.${s % PER}.${k}_proj.weight`;
    table[name] = { dtype: 'BF16', shape: k === 'down' ? [shape.hidden, shape.inter] : [shape.inter, shape.hidden], data_offsets: [at, at + b.length] };
    where[name] = 'a.safetensors'; at += b.length; parts.push(b);
  }
  const head = Buffer.from(JSON.stringify(table)), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(head.length));
  const files: Record<string, Buffer> = { '/a.safetensors': Buffer.concat([size, head, ...parts]), '/model.safetensors.index.json': Buffer.from(JSON.stringify({ weight_map: where })) };
  return { ...await serveFiles(files), raw };
}

/** Those files over HTTP, whole or by byte range. */
export async function serveFiles(files: Record<string, Buffer>) {
  const seen = { bytes: 0, refuse: 0 };
  const server = createServer((q, r) => {
    const b = files[q.url!], range = /bytes=(\d+)-(\d+)/.exec(q.headers.range ?? '');
    if (seen.refuse > 0) { seen.refuse--; r.writeHead(503).end(); return; }
    if (!b) { r.writeHead(404).end(); return; }
    const out = range ? b.subarray(Number(range[1]), Number(range[2]) + 1) : b;
    seen.bytes += out.length;
    r.writeHead(range ? 206 : 200).end(out);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, total: Object.values(files).reduce((a, b) => a + b.length, 0), close: () => new Promise<void>((ok) => { server.close(() => ok()); server.closeAllConnections(); }) };
}
