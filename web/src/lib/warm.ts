// How many of the experts a word needs are still in a computer's memory from the words before it. Which ones stay when there is
// room for only some is decided by the file the GLM server uses as well (node/src/glm/hall.ts).
import { Keeper } from './keeper.ts';

/** For every word, how many of its calls find their expert there. `picks`: an expert of 256 for each call, word by word, layer by layer. `last`: the one used longest ago goes, as in most caches. */
export function warm(picks: Uint8Array, room: number, last = false, layers = 75, top = 8, per = 256): number[] {
  const each = layers * top, keeper = new Keeper(layers, per), here = new Set<number>(), out: number[] = [];
  for (let at = 0; at + each <= picks.length; at += each) {
    let found = 0;
    for (let l = 0; l < layers; l++) {
      const own = Array.from({ length: top }, (_, k) => l * per + picks[at + l * top + k]), away = own.filter((s) => !here.has(s));
      keeper.called(own); found += top - away.length;
      if (room < top) continue;
      const over = Math.max(0, here.size + away.length - room), may = [...here].filter((s) => !own.includes(s));
      for (const s of last ? may.slice(0, over) : keeper.least(may, over, l)) here.delete(s);
      for (const s of own) { here.delete(s); here.add(s); }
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

/** A memory size someone asked about, from ?gb=48, so a reply can show their own computer. */
export const asked = (search: string) => { const v = Number(new URLSearchParams(search).get('gb')); return Number.isInteger(v) && v >= 4 && v <= 1024 ? v : null; };

/** What a visitor posts about their own memory: only what the page just showed them. */
export const said = (gb: number, held: number, ready: number) => `My ${gb} GB would hold ${held}% of GLM-5.2, the open giant. With that, ${ready}% of what each word needs is already in memory.\n\nThe rest Quorum asks of other people's computers.`;

/** The memory sizes /poem offers, each with its own address (/poem/16gb/) and link picture (og-poem-16.jpg). */
export const WARM_SIZES = [8, 16, 24, 32, 64, 128];

/** Over the second line of the poem, once some of it has been read: the share of each word's calls already in memory, in percent. */
export const part = (had: number[], second: number, calls = 600) => { const l = had.slice(second); return Math.round((100 * l.reduce((a, b) => a + b, 0)) / (l.length * calls)); };

