// Per-seat call counts for a live floor: every routed token adds one call to each seat its gate picked in each layer.
// The share the busiest 5% of seats take is the number the front bench is sized on, measured instead of assumed.

export type SeatRoutes = ReadonlyArray<ReadonlyArray<{ seats: ReadonlyArray<number> }>>;

export const FRONT_SHARE = 0.05;

export function countSeatCalls(calls: number[], routes: SeatRoutes): void {
  for (const token of routes) for (const layer of token) for (const seat of layer.seats) if (seat >= 0 && seat < calls.length) calls[seat]++;
}

export type SeatStats = {
  calls: number[];
  total: number;
  called: number;
  busiest: { seats: number; calls: number; share: number | null };
};

export function seatStats(calls: ReadonlyArray<number>, share = FRONT_SHARE): SeatStats {
  const total = calls.reduce((a, b) => a + b, 0);
  const k = Math.max(1, Math.round(calls.length * share));
  const top = [...calls].sort((a, b) => b - a).slice(0, k).reduce((a, b) => a + b, 0);
  return {
    calls: [...calls],
    total,
    called: calls.filter((c) => c > 0).length,
    busiest: { seats: k, calls: top, share: total ? top / total : null },
  };
}
