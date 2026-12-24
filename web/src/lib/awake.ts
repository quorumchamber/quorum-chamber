// Laptops close. How many people have to sit on each seat for the model to keep talking anyway.
import { GOT_RIGHT } from './sendHome';

export const MOST_EACH = 6;

/** The share of seats with nobody there, when each machine is away `away` of the time and `each` of them hold every seat. */
export const nobodyThere = (away: number, each: number) => away ** each;

const measured = Object.entries(GOT_RIGHT).map(([empty, right]) => [Number(empty), right] as const).sort((a, b) => a[0] - b[0]);

/** Next words of the 901 that OLMoE gets right with that share of its seats empty: measured points, a straight line between them. */
export function wordsRight(empty: number): number {
  const k = Math.max(1, measured.findIndex(([e]) => e >= empty)), [e0, r0] = measured[k - 1], [e1, r1] = measured[k];
  return r0 + ((r1 - r0) * (empty - e0)) / (e1 - e0);
}
export const LAST_MEASURED = measured[measured.length - 1][0];

/** The fewest people on a seat that keep nine seats in ten answered. */
export function enough(away: number, filled = 0.9): number {
  let each = 1;
  while (nobodyThere(away, each) > 1 - filled + 1e-12) each++;
  return each;
}

/** Which machines are away in a drawing of `seats` seats. Raising `away` only ever closes more of them. */
export function machines(seats: number, most = MOST_EACH, seed = 7): Float64Array {
  let a = seed;
  const rand = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = new Float64Array(seats * most);
  for (let j = 0; j < most; j++) {
    const order = Array.from({ length: seats }, (_, i) => i);
    for (let i = seats - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [order[i], order[k]] = [order[k], order[i]]; }
    order.forEach((seat, rank) => { out[seat * most + j] = (rank + 0.5) / seats; });
  }
  return out;
}
