// Seats nobody is sitting in, drawn by a seed: the same seed empties the same seats everywhere, and a larger share only
// adds to a smaller one, so two shares can be compared fairly.
import { seatCount, seeded, type MoeConfig } from './moe.ts';

export function emptySeats(c: MoeConfig, share: number, seed: string): Uint8Array {
  const n = seatCount(c), gone = new Uint8Array(n), rand = seeded(seed), order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const seat of order.slice(0, Math.round(n * Math.min(1, Math.max(0, share))))) gone[seat] = 1;
  return gone;
}
