// How many of the experts a word needs are still in a computer's memory from the words before it. The one used longest ago makes room for a new one, the way the GLM server keeps its seats (node/src/glm/hall.ts).

/** For every word, how many of its calls find their expert there. `picks`: an expert of 256 for each call, word by word, layer by layer. */
export function warm(picks: Uint8Array, room: number, layers = 75, top = 8, per = 256): number[] {
  const each = layers * top, here = new Set<number>(), out: number[] = [];
  for (let at = 0; at + each <= picks.length; at += each) {
    let found = 0;
    for (let i = 0; i < each; i++) {
      const seat = Math.floor(i / top) * per + picks[at + i];
      if (here.delete(seat)) found++; else if (here.size >= room) here.delete(here.values().next().value!);
      if (room > 0) here.add(seat);
    }
    out.push(found);
  }
  return out;
}

/** Of the experts a word calls, how many are called again within the next `n` words. */
export function again(picks: Uint8Array, n: number, layers = 75, top = 8, per = 256): number {
  const each = layers * top, words = Math.floor(picks.length / each), of = Array.from({ length: words }, (_, w) => new Set(Array.from({ length: each }, (_, i) => Math.floor(i / top) * per + picks[w * each + i])));
  let hit = 0; for (let w = 0; w + n < words; w++) for (const s of of[w]) if (of.slice(w + 1, w + 1 + n).some((x) => x.has(s))) hit++;
  return hit / (each * (words - n));
}
