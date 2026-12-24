// One neuron's sum, added in whatever order you like, two ways: as 32-bit fractions, and as the whole numbers a seat adds.
import { BLOCK, packMatrix } from './pack4.ts';
import { squeeze } from './trial.ts';

export type Terms = { fractions: Float32Array; wholes: Float64Array };

/** Published 16-bit weights as numbers. */
export const weights16 = (bits: Uint16Array): Float32Array => new Float32Array(Uint32Array.from(bits, (b) => b << 16).buffer);

/** What gets added up: every weight times its input. A seat packs the weight to four bits and the input to twelve first. */
export function terms(weights: Float32Array, input: Float32Array): Terms {
  const n = weights.length, row = packMatrix(weights, 1, n), scales = new DataView(row.buffer, n / 2, (n / BLOCK) * 2), x = squeeze(input).q, wholes = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = Math.floor(i / BLOCK), c = i % BLOCK, pair = row[(b * BLOCK) / 2 + (c >> 5) * 16 + (c & 15)], w = c & 16 ? pair >> 4 : pair & 15;
    wholes[i] = ((w ^ 8) - 8) * scales.getUint16(b * 2, true) * x[i];
  }
  return { fractions: weights.map((w, i) => w * input[i]), wholes };
}

export const asStored = (n: number) => Uint16Array.from({ length: n }, (_, i) => i);

export function shuffled(n: number, random: () => number = Math.random): Uint16Array {
  const o = asStored(n);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)), k = o[i]; o[i] = o[j]; o[j] = k; }
  return o;
}

/** Both totals, one term after another in the order given. */
export function add({ fractions, wholes }: Terms, order: Uint16Array): { fraction: number; whole: number } {
  let fraction = 0, whole = 0;
  for (const i of order) { fraction = Math.fround(fraction + fractions[i]); whole += wholes[i]; }
  return { fraction, whole };
}
