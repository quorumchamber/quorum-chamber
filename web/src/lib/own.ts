// The part of an answer the asker's own browser works on: which seat was needed for the most of its words, and which words
// that makes. Our machines answer every call first, so nobody waits for a tab. The tab does the same math on its own.
import type { Token } from './wordtrace.ts';

/** Seats one tab may hold here, as many as the floor sends calls for. */
export const MOST_OWN = 4;
/** With more of the words than this in one color, there is nothing left to compare them with. */
const PLENTY = 0.7;

/** The word each token is part of, or -1 for one that is only space. */
export function wordAt(texts: readonly string[]): number[] {
  let word = -1, gap = true;
  return texts.map((t) => {
    let own = -1;
    for (const [part] of t.matchAll(/\s+|\S+/g)) {
      if (!/\S/.test(part)) { gap = true; continue; }
      if (gap) word++;
      gap = false;
      if (own < 0) own = word;
    }
    return own;
  });
}

/** For each token the seat that colors it: the first one of `done` that worked on any part of its word. */
export function hues(texts: readonly string[], done: readonly (number | null)[]): (number | null)[] {
  const at = wordAt(texts), of = new Map<number, number>();
  at.forEach((w, i) => { const s = done[i]; if (w >= 0 && s !== null && s !== undefined && !of.has(w)) of.set(w, s); });
  return at.map((w) => of.get(w) ?? null);
}

/** Words of an answer, and how many of them called one of `seats`. */
export function covered(toks: readonly Token[], seats: readonly number[]): { words: number; mine: number } {
  const at = wordAt(toks.map((t) => t.text)), mine = new Set<number>();
  toks.forEach((t, i) => { if (at[i] >= 0 && seats.some((s) => calls(t, s))) mine.add(at[i]); });
  return { words: at.reduce((a, b) => Math.max(a, b), -1) + 1, mine: mine.size };
}
const calls = (t: Token, seat: number, experts = 64) => t.e[Math.floor(seat / experts)]?.includes(seat % experts) ?? false;

/** The seat to take next: the one that adds the most words to those of `held`. Null when none adds any. */
export function offer(toks: readonly Token[], held: readonly number[]): { seat: number; words: number; mine: number } | null {
  const at = wordAt(toks.map((t) => t.text)), words = at.reduce((a, b) => Math.max(a, b), -1) + 1, by = new Map<number, Set<number>>(), have = new Set<number>();
  toks.forEach((t, i) => {
    if (at[i] < 0) return;
    if (held.some((s) => calls(t, s))) have.add(at[i]);
    t.e.forEach((layer, l) => layer.forEach((x) => { const s = l * 64 + x; let on = by.get(s); if (!on) by.set(s, (on = new Set())); on.add(at[i]); }));
  });
  type Pick = { seat: number; adds: number };
  let best: Pick | null = null, spare: Pick | null = null;
  for (const [seat, on] of by) {
    if (held.includes(seat)) continue;
    let adds = 0;
    for (const w of on) if (!have.has(w)) adds++;
    if (!adds) continue;
    if (!held.length && adds > words * PLENTY) { if (!spare || adds < (spare as Pick).adds) spare = { seat, adds }; continue; }
    if (!best || adds > (best as Pick).adds || (adds === (best as Pick).adds && seat < (best as Pick).seat)) best = { seat, adds };
  }
  const got = (best ?? spare) as Pick | null;
  return got && { seat: got.seat, words, mine: have.size + got.adds };
}
