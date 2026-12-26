// The link that makes the live model write an answer again, for an answer that was given somewhere else than on the site.
// It has to be the link web/src/lib/again.ts reads (test/telegram.test.ts holds the two together).
import { ofUs } from './ofUs.ts';

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', MOST_MARKS = 200;
export const MOST = 160, LONGEST = 400;

function checkOf(word: string, at: number): number {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(`${at} ${word}`, 'utf8')) h = Math.imul(h ^ b, 0x01000193);
  h ^= h >>> 15;
  return (h ^ (h >>> 7)) & 63;
}

/** About how wide a word is on the page, in em. A bar only has to look like the room its word will need. */
export const emOf = (word: string) => [...word].reduce((w, ch) => w + (/[ilj.,'’!:;|]/.test(ch) ? 0.26 : /[frtIJ()"-]/.test(ch) ? 0.36 : /[mwMW]/.test(ch) ? 0.82 : /[A-Z]/.test(ch) ? 0.64 : ch.codePointAt(0)! > 0x2e80 ? 1 : 0.53), 0);

/** Null when the answer has no words, or more of them than a link holds. */
export function linkOf(r: { q: string; seed: string; max: number; print: string; words: string[] }): string | null {
  if (!r.words.length || r.words.length > MOST_MARKS || r.q.length > LONGEST) return null;
  const w = r.words.map((x, i) => A[Math.max(1, Math.min(63, Math.round(emOf(x) * 4)))] + A[checkOf(x, i)]).join('');
  return `/again/#${new URLSearchParams({ q: r.q, s: r.seed, m: String(r.max), f: Buffer.from(r.print, 'hex').toString('base64url'), w, ...(!ofUs(r.q) && { i: '2' }) })}`;
}
