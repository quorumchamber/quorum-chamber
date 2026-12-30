// `quorum fits`, or from any terminal: curl https://quorumchamber.com/fits/16
// How much of GLM-5.2 a computer's memory could hold, drawn as all of its 19,200 experts: a column for each of the 75 layers that
// have them, 256 dots high, and every computer's share in a shade of its own. Sums only: nothing is read, run or sent.
import { Keeper } from './glm/keeper.ts';
import { GLM_5_2 } from './model/glm.ts';
import { POEM } from './poem-calls.ts';

/** The same sums as on the site (web/src/lib/fits.ts): the whole of it is its experts and the part all of them share, and memory is sold in gigabytes of 2^30 bytes. */
const EXPERT_BYTES = 20_094_976, roomIn = (gb: number) => (gb * 2 ** 30) / 1e9, WHOLE_GB = (GLM_5_2.seats * EXPERT_BYTES) / 1e9 + 18.5, LAYERS = GLM_5_2.layers - GLM_5_2.dense;
export const MOST_COMPUTERS = 64;
const MOST_GB = 2048;

/** Sizes that memory is sold in. What a system says it has is a little less than what was bought. */
const SOLD = [1, 2, 3, 4, 6, 8, 12, 16, 18, 20, 24, 32, 36, 40, 48, 64, 80, 96, 128, 160, 192, 256, 384, 512, 768, 1024, 1536, 2048];
export function sold(bytes: number): number {
  const gb = bytes / 2 ** 30;
  return SOLD.find((s) => gb <= s && gb >= s * 0.9) ?? Math.max(1, Math.round(gb));
}

/** `16`, `16,64`, `16+64gb`, or the bytes a system counts its memory in. Nothing for what isn't a size. */
export function sizesIn(said: string): number[] | null {
  const parts = said.split(/[\s,+~/]+/).filter(Boolean).map((p) => /^(\d+(?:\.\d+)?)(?:g|gb|gib)?$/i.exec(p)?.[1]);
  if (!parts.length || parts.length > MOST_COMPUTERS || parts.some((p) => !p)) return null;
  const gb = parts.map((p) => (Number(p) > 1e6 ? sold(Number(p)) : Number(p)));
  return gb.every((g) => g >= 1 && g <= MOST_GB) ? gb : null;
}

export function share(gb: number) {
  const room = roomIn(gb), alone = room >= WHOLE_GB, experts = alone ? GLM_5_2.seats : Math.min(GLM_5_2.seats, Math.floor((room * 1e9) / EXPERT_BYTES));
  return { alone, experts, like: Math.ceil(WHOLE_GB / room) };
}

/** Of the 600 calls of each word on the poem's second line, the share whose expert is still in a memory with room for `room` of them,
 * from the words before it, in percent. Which experts stay is what the GLM server's own memory decides (web/src/lib/warm.ts, the same sums). */
export function readyIn(room: number): number {
  const picks = Buffer.from(POEM.picks, 'base64'), layers = LAYERS, top = GLM_5_2.topK, per = GLM_5_2.experts, each = layers * top;
  const keeper = new Keeper(layers, per), here = new Set<number>(), had: number[] = [];
  for (let at = 0; at + each <= picks.length; at += each) {
    let found = 0;
    for (let l = 0; l < layers; l++) {
      const own = Array.from({ length: top }, (_, k) => l * per + picks[at + l * top + k]), away = own.filter((x) => !here.has(x));
      keeper.called(own); found += top - away.length;
      if (room < top) continue;
      const over = Math.max(0, here.size + away.length - room), may = [...here].filter((x) => !own.includes(x));
      for (const x of keeper.least(may, over, l)) here.delete(x);
      for (const x of own) { here.delete(x); here.add(x); }
    }
    had.push(found);
  }
  const line = had.slice(POEM.second);
  return Math.round((100 * line.reduce((a, b) => a + b, 0)) / (line.length * POEM.calls));
}

const n = (x: number) => x.toLocaleString('en-US'), dim = (s: string) => `\x1b[38;5;245m${s}\x1b[0m`, strong = (s: string) => `\x1b[1m${s}\x1b[0m`;
/** Shades of the computers that are there and, by turns, of the missing ones. All of them show on a dark window and on a white one. */
const LIT = [208, 35, 133, 32, 167, 37], AWAY = [31, 24], DOTS = 8, ROWS = GLM_5_2.experts / DOTS;

/** The experts as dots, two by four in a character. `edges`: where each computer's share ends. What lies past the last one is dim, in steps of `like`. */
export function dots(edges: number[], like: number): string[] {
  const end = edges.at(-1) ?? 0, color = (seat: number) => {
    const who = edges.findIndex((e) => seat < e);
    return who >= 0 ? LIT[who % LIT.length] : AWAY[Math.floor((seat - end) / Math.max(1, like)) % AWAY.length];
  };
  return Array.from({ length: ROWS }, (_, row) => {
    let line = '', was = -1;
    for (let l = 0; l < LAYERS; l++) {
      const c = color(l * GLM_5_2.experts + row * DOTS + DOTS / 2);
      if (c !== was) line += `\x1b[38;5;${was = c}m`;
      line += '⣿';
    }
    return `  ${line}\x1b[0m`;
  });
}

/** `mine`: said on the computer it is about. The words come last, where a small window still shows them. */
export function fitsSays(gb: number[], mine = false): string {
  const all = gb.reduce((a, b) => a + b, 0), { alone, experts, like } = share(all), one = gb.length === 1;
  let sum = 0;
  const edges = gb.map((g) => { sum += g; return Math.round((experts * sum) / all); });
  const who = one ? `${mine ? 'This computer’s' : 'A computer’s'} ${n(all)} GB` : `${gb.length} computers with ${n(all)} GB`, seats = n(GLM_5_2.seats);
  const more = Math.ceil((WHOLE_GB - roomIn(all)) / roomIn(16));
  const lines = alone ? [`${who} could hold all ${seats} experts of GLM-5.2.`]
    : [`${who} could hold ${n(experts)} of GLM-5.2’s ${seats} experts.`, one ? `${like} like it could hold them all.` : `${more} more with 16 GB${more === 1 ? '' : ' each'} could hold the rest.`];
  const warm = one && !alone;
  if (warm) lines.push(`With those, ${readyIn(experts)}% of what each word needs would already be in memory.`);
  return ['', ...dots(edges, one ? experts : share(16).experts), '', ...lines.map((l) => `  ${strong(l)}`), '',
    ...[`A dot is one expert, a column is one of ${LAYERS} layers, and every word`, `calls ${GLM_5_2.topK} in each column. All of it takes ${Math.round(WHOLE_GB)} GB, packed to 4 bits.`,
      'This counts the whole memory as free. Nothing was read or run.',
      ...(warm ? ['The share already in it is counted on the calls GLM-5.2 made for', 'two lines of a poem, over the second line.'] : [])].map((l) => `  ${dim(l)}`),
    '', `  Add your friends: https://quorumchamber.com/together/#${gb.map(Math.round).join('~')}`, ''].join('\n');
}

export const HOW_FITS = `
  How much of GLM-5.2 could your computer hold? Say its memory in GB:

    curl https://quorumchamber.com/fits/16

  A Mac knows its own:   curl https://quorumchamber.com/fits/$(sysctl -n hw.memsize)
  A few friends at once: curl https://quorumchamber.com/fits/16,24,64

`;
