// The live demo's model as a holder's seat: the same kernel and the same sums as the demo's own machines run, so an answer
// is either the same bytes as theirs or a wrong one.
//
// A vector travels as it left the floor, one float64 scale and a 12-bit integer a number, and an answer comes back as the
// float32 numbers the floor adds up: 4,104 bytes out and 8,192 back a call.
import { createHash } from 'node:crypto';
import { verifyProof } from '../model/merkle.ts';
import type { SeatBlob } from '../glm/runtime.ts';
import type { Make } from '../glm/shelf.ts';
import type { Wire } from '../floor/pool.ts';
import type { Runtime } from '../seat/server.ts';
import { ACT_MAX, Arena, quantMatrixBf16, type QBatch, type QMatrix } from './arena.ts';
import { expertBytes, expertTensors, OLMOE, runExpert, type Expert, type MoeConfig } from './moe.ts';
import { cut, seatAt } from './moeAt.ts';
import type { TensorSource } from './source.ts';

/** Seats in one arena, which holds 2 GB at most. */
const PER_ARENA = 256;
/** Answers in one request: 131 KB of them, which the relay carries. */
const ANSWERS = 16;

const shapes = (c: MoeConfig) => [[c.inter, c.hidden], [c.inter, c.hidden], [c.hidden, c.inter]] as const;
/** A seat's weights in memory and on disk: int8 rows, and one float64 scale a row. */
export const moeSeatBytes = (c: MoeConfig) => expertBytes(c) + 8 * (2 * c.inter + c.hidden);

/** The fingerprint the demo's machines print for the same expert (`expertLeaf`). Its place in the tree says which seat it is. */
export const moePrint = (bytes: Uint8Array) => createHash('sha256').update('quorum/expert/1').update(bytes).digest();

/** Gate, up and down as the model's files have them (bfloat16), packed the way every machine packs them. */
export function packMoeSeat(raw: Uint8Array[], c: MoeConfig): Uint8Array {
  const a = new Arena({ scratchInBytes: 16, scratchOutBytes: 16 }), out = new Uint8Array(moeSeatBytes(c));
  a.reserve(expertBytes(c) + 64);
  let at = 0;
  shapes(c).forEach(([rows, cols], i) => {
    const m = quantMatrixBf16(a, raw[i], rows, cols);
    for (const part of [new Uint8Array(a.i8(m.ptr, rows * cols)), new Uint8Array(m.scale.buffer)]) { out.set(part, at); at += part.length; }
  });
  return out;
}

/** How a machine makes this model's seats for its shelf. */
export const moeSeats = (source: TensorSource, c: MoeConfig): Make<Uint8Array[]> => ({
  bytes: moeSeatBytes(c),
  read: async (seat) => {
    const at = c === OLMOE && source.bytes ? seatAt(seat) : null;
    if (at) return cut(await source.bytes!(at.file, at.from, at.to + 1) as Uint8Array<ArrayBuffer>);
    const t = expertTensors(c, seat);
    return Promise.all([source.read(t.gate), source.read(t.up), source.read(t.down)]);
  },
  pack: (raw) => packMoeSeat(raw, c),
  print: (_seat, bytes) => moePrint(bytes),
  ending: 'q8',
});

export const moeVectorBytes = (c: MoeConfig) => 8 + c.hidden * 2;

function openVector(b: Uint8Array, n: number): QBatch | null {
  if (b.byteLength !== 8 + n * 2) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), scale = v.getFloat64(0, true), q = new Int16Array(n);
  if (!Number.isFinite(scale) || scale < 0) return null;
  for (let i = 0; i < n; i++) { q[i] = v.getInt16(8 + i * 2, true); if (q[i] > ACT_MAX || q[i] < -ACT_MAX) return null; }
  return { q, scale: Float64Array.of(scale), t: 1, n };
}

export class MoeRuntime implements Runtime {
  readonly name: string;
  readonly expects: string;
  readonly vector: number;
  private readonly held = new Map<number, { a: Arena; e: Expert }>();
  private a: Arena | null = null;

  constructor(readonly c: MoeConfig) {
    this.name = c.name;
    this.vector = moeVectorBytes(c);
    this.expects = `${this.vector} bytes: a float64 scale and ${c.hidden} integers of 12 bits`;
  }

  /** Fetch seats one by one, check each against the root on chain, and only then sit it. A bad one stops the load. */
  static async load(o: { c: MoeConfig; root: Uint8Array; seats: number[]; fetch: (seat: number) => Promise<SeatBlob> }): Promise<MoeRuntime> {
    const rt = new MoeRuntime(o.c);
    for (const seat of new Set(o.seats)) {
      const { bytes, proof } = await o.fetch(seat);
      if (bytes.length !== moeSeatBytes(o.c) || !verifyProof(o.root, moePrint(bytes), seat, proof)) throw new Error(`seat ${seat}: the weights do not match the root on chain`);
      rt.sit(seat, bytes);
    }
    return rt;
  }

  /** Puts a seat in memory. Only for bytes somebody has already checked: this doesn't. */
  sit(seat: number, bytes: Uint8Array) {
    if (this.held.has(seat)) return;
    if (!this.a || this.held.size % PER_ARENA === 0) this.a = new Arena({ scratchInBytes: 1 << 16, scratchOutBytes: 1 << 16 });
    const a = this.a;
    let at = 0;
    const [gate, up, down] = shapes(this.c).map(([rows, cols]): QMatrix => {
      const ptr = a.alloc(rows * cols);
      a.i8(ptr, rows * cols).set(new Int8Array(bytes.buffer, bytes.byteOffset + at, rows * cols));
      at += rows * cols;
      const scale = new Float64Array(bytes.slice(at, at + rows * 8).buffer);
      at += rows * 8;
      return { ptr, rows, cols, scale };
    });
    this.held.set(seat, { a, e: { seat, gate, up, down } });
  }

  get seats() {
    return [...this.held.keys()];
  }
  has(seat: number) {
    return this.held.has(seat);
  }

  answer(seats: number[], bytes: Uint8Array): Uint8Array | null {
    const x = openVector(bytes, this.c.hidden), one = this.c.hidden * 4;
    if (!x) return null;
    const out = new Uint8Array(seats.length * one);
    seats.forEach((s, i) => { const { a, e } = this.held.get(s)!, y = runExpert(a, this.c, e, x); out.set(new Uint8Array(y.buffer, y.byteOffset, one), i * one); });
    return out;
  }
}

/** One token's vector for `moeWire`: its scale, then its integers. Sent like this, a seat works on the floor's own numbers and not on a copy rounded twice. */
export function moeVector(x: QBatch, tok: number): Float64Array {
  const v = new Float64Array(x.n + 1);
  v[0] = x.scale[tok];
  v.set(x.q.subarray(tok * x.n, (tok + 1) * x.n), 1);
  return v;
}

export function moeWire(c: MoeConfig): Wire<MoeRuntime> {
  const one = c.hidden * 4;
  const pack = (x: Float64Array) => {
    const b = new Uint8Array(moeVectorBytes(c)), v = new DataView(b.buffer);
    v.setFloat64(0, x[0], true);
    for (let i = 0; i < c.hidden; i++) v.setInt16(8 + i * 2, x[i + 1], true);
    return b;
  };
  const read = (b: Uint8Array) => {
    if (!b.length || b.length % one) throw new Error(`sent ${b.length} bytes, not a whole number of answers`);
    return Array.from({ length: b.length / one }, (_, i) => Float64Array.from(new Float32Array(new Uint8Array(b.subarray(i * one, (i + 1) * one)).buffer)));
  };
  return {
    most: ANSWERS,
    ask: (asks) => ({ seats: asks.map((a) => a.seats.join(',')).join(';'), body: Buffer.concat(asks.map((a) => pack(a.x))) }),
    read,
    copy: (runtime, seat, x) => read(runtime.answer([seat], pack(x))!)[0],
  };
}
