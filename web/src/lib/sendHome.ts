// Seats to leave empty for the next question, drawn by lot, and the map of them the floor reads.

/** The gate calls eight experts in a layer, so every layer keeps at least that many. */
const KEEP = 8;

/** 1 for every seat sent home. `share` of all of them, wherever they fall. */
export function sendHome(layers: number, perLayer: number, share: number, rand: () => number = Math.random): Uint8Array {
  const n = layers * perLayer, home = new Uint8Array(n), left = new Array<number>(layers).fill(perLayer), order = Array.from({ length: n }, (_, i) => i);
  let to = Math.round(n * share);
  for (let i = 0; i < n && to > 0; i++) {
    const j = i + Math.floor(rand() * (n - i));
    [order[i], order[j]] = [order[j], order[i]];
    const layer = Math.floor(order[i] / perLayer);
    if (left[layer] <= KEEP) continue;
    home[order[i]] = 1;
    left[layer]--;
    to--;
  }
  return home;
}

export function seatMap(home: Uint8Array): string {
  const bits = new Uint8Array(Math.ceil(home.length / 8));
  home.forEach((v, i) => { if (v) bits[i >> 3] |= 1 << (i & 7); });
  return btoa(String.fromCharCode(...bits));
}

/** Next words the model got right in twelve short texts of ours, 901 words, with that share of the seats empty (docs/olmoe/empty.json). */
export const GOT_RIGHT: Record<number, number> = { 0: 501, 0.05: 488, 0.1: 473, 0.25: 390, 0.5: 183, 0.75: 22 };
