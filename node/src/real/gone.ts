// Seats nobody is sitting in, drawn by a seed: the same seed empties the same seats everywhere, and a larger share only
// adds to a smaller one, so two shares can be compared fairly.
import { seatCount, seatOf, seeded, type MoeConfig } from './moe.ts';

export function emptySeats(c: MoeConfig, share: number, seed: string): Uint8Array {
  const n = seatCount(c), gone = new Uint8Array(n), rand = seeded(seed), order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const seat of order.slice(0, Math.round(n * Math.min(1, Math.max(0, share))))) gone[seat] = 1;
  return gone;
}

/** An asker's choice of empty seats: a base64 map, one bit a seat. Every layer keeps as many experts as the gate calls. Nothing empty is no choice. */
export function roomFrom(c: MoeConfig, map: unknown): Uint8Array | undefined {
  const n = seatCount(c), bits = typeof map === 'string' ? Buffer.from(map, 'base64') : null;
  if (!bits || bits.length !== Math.ceil(n / 8)) throw new Error(`empty must be a base64 map of ${n} seats, one bit each`);
  const gone = Uint8Array.from({ length: n }, (_, i) => (bits[i >> 3] >> (i & 7)) & 1);
  for (let l = 0; l < c.layers; l++) {
    const left = c.experts - gone.subarray(seatOf(c, l, 0), seatOf(c, l + 1, 0)).reduce((a, b) => a + b, 0);
    if (left < c.topK) throw new Error(`layer ${l + 1} keeps ${left} experts and a word calls ${c.topK}`);
  }
  return gone.some(Boolean) ? gone : undefined;
}

export const sameRoom = (a?: Uint8Array, b?: Uint8Array) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
