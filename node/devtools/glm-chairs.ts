// How many of the 600 seats a word of GLM-5.2 calls would have to come off the disk, on machines with memory for some of the
// 19,200. Counted over the calls the real model made (docs/glm/poem.json, 25 tokens; first-word.json, 10): every one in the
// order it came, the seat called longest ago leaving first (src/glm/hall.ts).
//   npx tsx devtools/glm-chairs.ts
import { readFileSync } from 'node:fs';
import { seatBytes } from '../src/glm/q4.ts';

type Layer = { layer: number; picks?: [expert: number, weight: number][][] };
const GB = [24, 32, 38, 50, 80, 100, 386];
for (const file of ['poem', 'first-word']) {
  const layers = (JSON.parse(readFileSync(new URL(`../../docs/glm/${file}.json`, import.meta.url), 'utf8')).layers as Layer[]).filter((l) => l.picks?.some((p) => p?.length)), words = layers[0].picks!.length;
  console.log(`${file}: ${words} tokens, ${layers.length} layers, ${layers.reduce((n, l) => n + l.picks!.at(-1)!.length, 0)} calls a token`);
  for (const gb of GB) {
    const chairs = Math.floor((gb * 1e9) / seatBytes()), here = new Set<number>(), read: number[] = [];
    for (let w = 0; w < words; w++) {
      let missed = 0;
      for (const { layer, picks } of layers) for (const [e] of picks![w]) {
        const seat = layer * 256 + e;
        if (!here.delete(seat)) { missed++; if (here.size === chairs) here.delete(here.values().next().value!); }
        here.add(seat);
      }
      read.push(missed);
    }
    const late = read.slice(words >> 1);
    console.log(`  ${String(gb).padStart(3)} GB of seats: ${Math.round(late.reduce((a, b) => a + b, 0) / late.length)} read a token once it is going, the first ${read[0]}`);
  }
}
