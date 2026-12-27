// A GLM-5.2 seat behind Quorum's call protocol: the same tabs, credit and signed tallies as the toy chamber, with the
// 4-bit kernel doing the work and the vectors travelling as their own bytes.
//
// On the wire a vector is one float32 scale and 6,144 int16 values: 12,292 bytes out and 12,292 back per seat.
import { leafHash, verifyProof } from '../model/merkle.ts';
import { quantVec, type QBatch } from '../real/arena.ts';
import type { Runtime } from '../seat/server.ts';
import { GLM_EXPERT, SeatMemory, answer, seatBytes, seatExpert, type ExpertShape, type Q4Expert, type SeatChip } from './q4.ts';

const I16 = 32767;
export const vectorBytes = (n: number = GLM_EXPERT.hidden) => 4 + n * 2;

/** The vector a floor sends: 12-bit integers, the width the kernel's exact sums are built for. */
export function encodeInput(x: ArrayLike<number>): Uint8Array {
  const q = new Int16Array(x.length), scale = Math.fround(quantVec(x, q));
  return frame(q, scale);
}

/** A seat's answer: the full 16 bits, since nothing multiplies it again before the floor adds it up. */
export function encodeOutput(y: ArrayLike<number>, into: Uint8Array = new Uint8Array(vectorBytes(y.length)), at = 0): Uint8Array {
  let m = 0;
  for (let i = 0; i < y.length; i++) m = Math.max(m, Math.abs(y[i]));
  const scale = Math.fround(m / I16), q = new Int16Array(y.length);
  if (scale > 0) for (let i = 0; i < y.length; i++) q[i] = Math.max(-I16, Math.min(I16, Math.round(y[i] / scale)));
  return frame(q, scale, into, at);
}

function frame(q: Int16Array, scale: number, into: Uint8Array = new Uint8Array(vectorBytes(q.length)), at = 0) {
  const v = new DataView(into.buffer, into.byteOffset + at, vectorBytes(q.length));
  v.setFloat32(0, scale, true);
  for (let i = 0; i < q.length; i++) v.setInt16(4 + i * 2, q[i], true);
  return into;
}

function unframe(b: Uint8Array, n: number, most: number): { q: Int16Array; scale: number } | null {
  if (b.byteLength !== vectorBytes(n)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), scale = v.getFloat32(0, true), q = new Int16Array(n);
  if (!Number.isFinite(scale) || scale < 0) return null;
  for (let i = 0; i < n; i++) { q[i] = v.getInt16(4 + i * 2, true); if (q[i] > most || q[i] < -most) return null; }
  return { q, scale };
}

export function decodeOutput(b: Uint8Array, n: number = GLM_EXPERT.hidden): Float64Array {
  const f = unframe(b, n, I16);
  if (!f) throw new Error('that is not an answer from a seat');
  return Float64Array.from(f.q, (v) => v * f.scale);
}

export type SeatBlob = { bytes: Uint8Array; proof: Buffer[] };

export class GlmRuntime implements Runtime {
  readonly name: string;
  readonly expects: string;
  readonly vector: number;
  private readonly held = new Map<number, { mem: SeatMemory; e: Q4Expert }>();
  private readonly free: { mem: SeatMemory; e: Q4Expert }[] = [];
  private mem: { mem: SeatMemory; seats: number } | null = null;

  constructor(name: string, readonly shape: ExpertShape = GLM_EXPERT, private readonly perBlock = 100, private readonly chip: SeatChip | null = null) {
    this.name = name;
    this.vector = vectorBytes(shape.hidden);
    this.expects = `${vectorBytes(shape.hidden)} bytes: a float32 scale and ${shape.hidden} integers of 12 bits`;
  }

  /** Fetch seats one by one, check each against the root on chain, and only then sit it. A bad one stops the load. */
  static async load(o: { name: string; root: Uint8Array; seats: number[]; fetch: (seat: number) => Promise<SeatBlob>; shape?: ExpertShape; perBlock?: number; /** A kernel compiled for this chip (glm/seat-chip.ts). */ chip?: SeatChip | null }): Promise<GlmRuntime> {
    const shape = o.shape ?? GLM_EXPERT, rt = new GlmRuntime(o.name, shape, o.perBlock, o.chip);
    for (const seat of new Set(o.seats)) {
      const { bytes, proof } = await o.fetch(seat);
      if (bytes.length !== seatBytes(shape) || !verifyProof(o.root, leafHash(seat, bytes), seat, proof)) throw new Error(`seat ${seat}: the weights do not match the root on chain`);
      rt.sit(seat, bytes);
    }
    return rt;
  }

  /** Puts a seat in memory. Only for bytes somebody has already checked: this doesn't. */
  sit(seat: number, bytes: Uint8Array) {
    const old = this.free.pop();
    if (!old && (!this.mem || this.mem.seats === this.perBlock)) this.mem = { mem: new SeatMemory(1, this.shape, undefined, this.chip), seats: 0 };
    if (!old) this.mem!.seats++;
    const mem = old?.mem ?? this.mem!.mem;
    this.held.set(seat, { mem, e: seatExpert(mem, bytes, old?.e) });
  }

  /** Lets a seat go. The next one to sit takes its place in memory. */
  leave(seat: number) {
    const h = this.held.get(seat);
    if (h) { this.held.delete(seat); this.free.push(h); }
  }

  get seats() {
    return [...this.held.keys()];
  }
  has(seat: number) {
    return this.held.has(seat);
  }

  answer(seats: number[], bytes: Uint8Array): Uint8Array | null {
    const f = unframe(bytes, this.shape.hidden, 2047);
    if (!f) return null;
    const x: QBatch = { q: f.q, scale: Float64Array.of(f.scale), t: 1, n: this.shape.hidden }, one = vectorBytes(this.shape.hidden);
    const out = new Uint8Array(seats.length * one);
    seats.forEach((s, i) => { const h = this.held.get(s)!; encodeOutput(answer(h.mem, h.e, x), out, i * one); });
    return out;
  }
}
