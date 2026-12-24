// The live demo's seats stood in a row by how often each was called, and what that comes to for the reader: one call every so many words.

/** Every word the demo's model reads or writes calls 8 of 64 experts in each of its 16 layers. */
export const CALLS_A_WORD = 16 * 8;

export type LineUp = {
  /** Seat numbers from the quietest to the busiest; seats called equally often stay in seat order. */
  order: number[];
  words: number;
  called: number;
  least: number;
  middle: number;
  most: number;
};

export function lineUp(calls: ReadonlyArray<number>): LineUp {
  const order = calls.map((_, id) => id).sort((a, b) => calls[a] - calls[b] || a - b);
  const total = calls.reduce((a, b) => a + b, 0), at = (rank: number) => calls[order[rank]] ?? 0;
  return { order, words: total / CALLS_A_WORD, called: calls.filter((c) => c > 0).length, least: at(0), middle: at(order.length >> 1), most: at(order.length - 1) };
}

/** "every 66 words", "every 2.5 words", "not called yet". */
export function pace(calls: number, words: number): string {
  if (!calls) return 'not called yet';
  const gap = words / calls;
  if (gap < 1.05) return 'every single word';
  return gap < 9.5 ? `every ${Number(gap.toFixed(1))} words` : `every ${Math.round(gap).toLocaleString('en-US')} words`;
}

/** Two or three round lines to read the bars against. */
export function ticks(most: number): number[] {
  if (most < 4) return [];
  const rough = most / 3, ten = 10 ** Math.floor(Math.log10(rough)), step = ten * [1, 2, 5, 10].find((v) => v * ten >= rough)!;
  return Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step).filter((v) => v < most * 0.98);
}
