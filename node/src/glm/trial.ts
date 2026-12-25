// One published GLM-5.2 expert, made into a seat on this machine and held against the original weights.
import { quantBatch } from '../real/arena.ts';
import { leafHash } from '../model/merkle.ts';
import { Checkpoint, FIRST, LAYERS, PER } from './checkpoint.ts';
import { LAYER_3_LEAVES } from './leaves.ts';
import { GLM_EXPERT, SeatMemory, answer, packExpert, seatExpert, type ExpertShape } from './q4.ts';
import { silu } from '../model/exp.ts';

/** One matrix times one vector, in float64: the reference a seat is compared with. */
export const times = (w: Float32Array, rows: number, cols: number, x: ArrayLike<number>) => Float64Array.from({ length: rows }, (_, r) => {
  let s = 0;
  for (let c = 0, o = r * cols; c < cols; c++) s += w[o + c] * x[c];
  return s;
});
export { silu };

/** The same random inputs on every machine and every run. */
export function randomInputs(count: number, size: number, seed = 52): Float64Array[] {
  let state = seed;
  const rnd = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  return Array.from({ length: count }, () => Float64Array.from({ length: size }, normal));
}
export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; } return ab / Math.sqrt(aa * bb); };
export const relative = (ref: ArrayLike<number>, y: ArrayLike<number>) => { let dd = 0, rr = 0; for (let i = 0; i < ref.length; i++) { dd += (ref[i] - y[i]) ** 2; rr += ref[i] ** 2; } return Math.sqrt(dd / rr); };

export type Weights = { g: Float32Array; u: Float32Array; d: Float32Array };

export async function expertWeights(from: Checkpoint, seat: number, { hidden, inter, first = FIRST, per = PER, layers = LAYERS }: ExpertShape = GLM_EXPERT): Promise<Weights> {
  if (!Number.isInteger(seat) || seat < 0 || seat >= per * layers) throw new Error(`seats are 0-${per * layers - 1}`);
  const name = (m: string) => `model.layers.${first + Math.floor(seat / per)}.mlp.experts.${seat % per}.${m}_proj.weight`;
  const [g, u, d] = await Promise.all([from.matrix(name('gate'), inter, hidden), from.matrix(name('up'), inter, hidden), from.matrix(name('down'), hidden, inter)]);
  return { g, u, d };
}

/** The original expert's answer to one input. */
export function original({ g, u, d }: Weights, x: ArrayLike<number>, { hidden, inter }: ExpertShape = GLM_EXPERT): Float64Array {
  const a = times(g, inter, hidden, x), b = times(u, inter, hidden, x);
  return times(d, hidden, inter, a.map((v, i) => silu(v) * b[i]));
}

/** The fingerprint this seat should have, for the layers that have been packed and checked in full. */
export const knownLeaf = (seat: number) => (seat < PER ? Buffer.from(LAYER_3_LEAVES, 'base64').subarray(seat * 32, seat * 32 + 32) : null);

export type Trial = { blob: Buffer; leaf: Buffer; known: Buffer | null; packMs: number; callMs: number; cosine: number };

/** Pack one expert, put it in seat memory and ask it and the original the same things. */
export function tryExpert(w: Weights, seat: number, inputs = 16, shape: ExpertShape = GLM_EXPERT): Trial {
  const t0 = performance.now(), blob = packExpert(w.g, w.u, w.d, shape), packMs = performance.now() - t0;
  const mem = new SeatMemory(1, shape), e = seatExpert(mem, blob), ms: number[] = [];
  let sum = 0;
  for (const x of randomInputs(inputs, shape.hidden)) {
    const q = quantBatch([x], shape.hidden);
    let y = answer(mem, e, q);
    for (let go = 0; go < 6; go++) { const a = performance.now(); y = answer(mem, e, q); ms.push(performance.now() - a); }
    sum += cosine(original(w, x, shape), y);
  }
  return { blob, leaf: leafHash(seat, blob), known: knownLeaf(seat), packMs, callMs: ms.sort((a, b) => a - b)[ms.length >> 1], cosine: sum / inputs };
}
