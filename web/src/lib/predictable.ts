import { told } from './floor.ts';

/** One word of somebody's sentence, and what the model expected in its place (node/src/real/foresee.ts). */
export type Foreseen = { word: string; given?: true; mark?: true; seen: boolean; chance: number; said?: string; sure?: number };
export type Read = { queue?: (d: { position: number }) => void; start?: (d: { tokens: number }) => void; word?: (w: Foreseen) => void; done?: (d: { calls: number; seats: number }) => void; error?: (d: { message: string }) => void };

export const MOST = 160, FEWEST = 3;
export const foresee = (text: string, on: Read, signal?: AbortSignal) => told('foresee', { text }, on, signal);

/** What somebody typed, as the floor reads it. */
export const tidy = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, MOST).trim();
const trim = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), bare = (w: string) => trim(w).toLowerCase();

/** The same word cut into other pieces is still the same word. */
export const settle = (w: Foreseen): Foreseen => (!w.given && !w.mark && !w.seen && bare(w.word) === bare(w.said ?? '') ? { word: w.word, seen: true, chance: w.chance } : w);

export function score(words: readonly Foreseen[]) {
  const of = words.filter((w) => !w.given && !w.mark), seen = of.filter((w) => w.seen).length;
  return { of: of.length, seen, percent: of.length ? Math.round((100 * seen) / of.length) : 0 };
}

/** The wrong guess it was surest of, with the few words that led it there. "Piano" for "accordion" is a better story than "it" for "the", so longer words go first. */
export function surprise(words: readonly Foreseen[]): { after: string; said: string; word: string; sure: number } | null {
  const long = (w: Foreseen) => (Math.min(bare(w.said!).length, bare(w.word).length) > 3 ? 1 : 0);
  let at = -1;
  words.forEach((w, i) => {
    if (w.given || w.mark || w.seen || !bare(w.said ?? '')) return;
    if (at < 0 || (long(w) - long(words[at]) || w.sure! - words[at].sure!) > 0) at = i;
  });
  if (at < 0) return null;
  const w = words[at];
  return { after: words.slice(Math.max(0, at - 4), at).map((x) => x.word).join(' ').replace(/[^\p{L}\p{N}]+$/u, ''), said: trim(w.said!), word: trim(w.word), sure: Math.round(100 * w.sure!) };
}

/** A friend's score out of a link, 0 to 100. */
export function friendIn(search: string): number | null {
  const v = new URLSearchParams(search).get('beat');
  return v !== null && /^\d{1,3}$/.test(v) && Number(v) <= 100 ? Number(v) : null;
}

export const beside = (mine: number, friend: number) => (mine === friend ? `Your friend got ${friend}% too. Call it a draw.` : mine < friend ? `Your friend got ${friend}%, so you’re the one it can’t read.` : `Your friend got ${friend}%, and it had an easier time with you.`);
