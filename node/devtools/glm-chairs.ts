// How many of the 600 seats a word of GLM-5.2 calls would have to come off the disk, on machines with memory for some of the
// 19,200. Counted over the calls the real model made (docs/glm/poem.json, 25 tokens; first-word.json, 10): every one in the
// order it came, the seat worth least leaving first (src/glm/keeper.ts), and beside it the seat called longest ago.
//   npx tsx devtools/glm-chairs.ts
import { readFileSync } from 'node:fs';
import { Keeper } from '../src/glm/keeper.ts';
import { seatBytes } from '../src/glm/q4.ts';

type Layer = { layer: number; picks?: [expert: number, weight: number][][] };
const GB = [8, 16, 24, 32, 38, 50, 80, 100, 386];
for (const file of ['poem', 'first-word']) {
  const layers = (JSON.parse(readFileSync(new URL(`../../docs/glm/${file}.json`, import.meta.url), 'utf8')).layers as Layer[]).filter((l) => l.picks?.some((p) => p?.length)), words = layers[0].picks!.length;
  console.log(`${file}: ${words} tokens, ${layers.length} layers, ${layers.reduce((n, l) => n + l.picks!.at(-1)!.length, 0)} calls a token`);
  for (const gb of GB) {
    const chairs = Math.floor((gb * 1e9) / seatBytes()), late = (byWorth: boolean) => {
      const here = new Set<number>(), read: number[] = [], keeper = new Keeper(layers.length, 256);
      for (let w = 0; w < words; w++) read.push(layers.reduce((missed, { picks }, l) => {
        const own = picks![w].map(([e]) => l * 256 + e), away = own.filter((s) => !here.has(s)), over = here.size + away.length - chairs, may = [...here].filter((s) => !own.includes(s));
        keeper.called(own);
        for (const s of byWorth ? keeper.least(may, over, l) : may.slice(0, Math.max(0, over))) here.delete(s);
        for (const s of own) { here.delete(s); here.add(s); }
        return missed + away.length;
      }, 0));
      const half = read.slice(words >> 1);
      return Math.round(half.reduce((a, b) => a + b, 0) / half.length);
    };
    console.log(`  ${String(gb).padStart(3)} GB of seats: ${late(true)} read a token once it is going, ${late(false)} the usual way`);
  }
}
