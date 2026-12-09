// The call between a floor and a seat, in bytes. One request per seat machine per layer:
//
//   "QRM1" | u32 layer | u32 tokens | u32 hidden | u32 jobs | f64 scale[tokens] | i16 x[tokens*hidden] | u32 seat[jobs] | u32 tok[jobs]
//
// The answer is jobs*hidden float32 values, in job order. Only quantised vectors travel: no text, no weights.
import type { QBatch } from './arena.ts';
import type { ExpertJob } from './moe.ts';

const MAGIC = 0x314d5251;

export function encodeCall(layer: number, x: QBatch, jobs: ExpertJob[]): Buffer {
  const head = 20;
  const size = head + x.t * 8 + x.t * x.n * 2 + jobs.length * 8;
  const b = Buffer.alloc(size);
  b.writeUInt32LE(MAGIC, 0);
  b.writeUInt32LE(layer, 4);
  b.writeUInt32LE(x.t, 8);
  b.writeUInt32LE(x.n, 12);
  b.writeUInt32LE(jobs.length, 16);
  let o = head;
  for (let k = 0; k < x.t; k++, o += 8) b.writeDoubleLE(x.scale[k], o);
  Buffer.from(x.q.buffer, x.q.byteOffset, x.t * x.n * 2).copy(b, o);
  o += x.t * x.n * 2;
  for (const j of jobs) {
    b.writeUInt32LE(j.seat, o);
    b.writeUInt32LE(j.tok, o + 4);
    o += 8;
  }
  return b;
}

export function decodeCall(b: Buffer, hidden: number): { layer: number; x: QBatch; jobs: ExpertJob[] } {
  if (b.length < 20 || b.readUInt32LE(0) !== MAGIC) throw new Error('not a Quorum call');
  const layer = b.readUInt32LE(4), t = b.readUInt32LE(8), n = b.readUInt32LE(12), nj = b.readUInt32LE(16);
  if (n !== hidden) throw new Error(`vector size ${n}, this seat serves ${hidden}`);
  if (t === 0 || t > 4096 || nj === 0 || nj > 65536) throw new Error('bad call size');
  const want = 20 + t * 8 + t * n * 2 + nj * 8;
  if (b.length !== want) throw new Error(`call is ${b.length} bytes, expected ${want}`);
  let o = 20;
  const scale = new Float64Array(t);
  for (let k = 0; k < t; k++, o += 8) scale[k] = b.readDoubleLE(o);
  const q = new Int16Array(t * n);
  Buffer.from(q.buffer).set(b.subarray(o, o + t * n * 2));
  o += t * n * 2;
  const jobs: ExpertJob[] = [];
  for (let i = 0; i < nj; i++, o += 8) {
    const tok = b.readUInt32LE(o + 4);
    if (tok >= t) throw new Error('job names a token that was not sent');
    jobs.push({ seat: b.readUInt32LE(o), tok });
  }
  return { layer, x: { q, scale, t, n }, jobs };
}

export function encodeOutputs(outs: Float32Array[], hidden: number): Buffer {
  const b = Buffer.alloc(outs.length * hidden * 4);
  outs.forEach((o, i) => Buffer.from(o.buffer, o.byteOffset, hidden * 4).copy(b, i * hidden * 4));
  return b;
}

export function decodeOutputs(b: Uint8Array, jobs: number, hidden: number): Float32Array[] {
  if (b.length !== jobs * hidden * 4) throw new Error(`answer is ${b.length} bytes, expected ${jobs * hidden * 4}`);
  const all = new Float32Array(jobs * hidden);
  new Uint8Array(all.buffer).set(b);
  return Array.from({ length: jobs }, (_, i) => all.subarray(i * hidden, (i + 1) * hidden));
}
