// A link that makes the live model write an answer again. It carries the question, the seed behind every pick of a word, and
// the fingerprint of the first run. It doesn't carry the answer: a word is only its width and six bits of a hash, enough to
// draw a bar and to tick the word off when it comes out again. So nobody can put words in the model's mouth by editing a link.
import { HELPFUL, ofUs } from './ofUs.ts';

export const PATH = '/again/', TEMPERATURE = 0.7, MOST = 160;
/** first: made while the model was told about Quorum before every question. Such a link says nothing about it. */
export type Run = { q: string; seed: string; max: number; print: string; marks: Mark[]; told: Told };
export type Told = 'first' | 'plain';
export type Mark = { /** quarters of an em, 63 at most */ wide: number; check: number };

/** What the model was told before the answer. It goes along with the question, so a link keeps its answer when the live page changes its mind about this. */
const TOLD: Record<Told, string> = {
  first: "You are the live chamber of Quorum, running OLMoE-1B-7B-0125-Instruct, an open model from the Allen Institute for AI, split into 1,024 experts on 6 team machines. Quorum is a Solana project that will split GLM-5.2, a much larger open model, across its token holders' computers and pay them in USDC, not SOL, when their machine helps answer. Answer briefly.",
  plain: HELPFUL,
};
export const toldFor = (q: string): Told => (ofUs(q) ? 'first' : 'plain');
export const messagesOf = (q: string, told: Told) => [{ role: 'system' as const, content: TOLD[told] }, { role: 'user' as const, content: q }];

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', LONGEST = 400, WORDS = 200;

/** Six bits of where a word stands and what it is. One wrong word in 64 slips through here, and none gets past the fingerprint. */
export function checkOf(word: string, at: number): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(`${at} ${word}`)) h = Math.imul(h ^ b, 0x01000193);
  h ^= h >>> 15;
  return (h ^ (h >>> 7)) & 63;
}

export const marksOf = (words: string[], em: (word: string) => number): Mark[] => words.map((w, i) => ({ wide: Math.max(1, Math.min(63, Math.round(em(w) * 4))), check: checkOf(w, i) }));

const pack = (print: string) => btoa(String.fromCharCode(...print.match(/../g)!.map((h) => parseInt(h, 16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = (s: string) => Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

/** What comes after the address. Everything is behind the #, which a browser keeps to itself. */
export const linkOf = (r: Run) => `${PATH}#${new URLSearchParams({ q: r.q, s: r.seed, m: String(r.max), f: pack(r.print), w: r.marks.map((m) => A[m.wide] + A[m.check]).join(''), ...(r.told === 'plain' && { i: '2' }) })}`;

/** Reads a link back, or null when it isn't one or was cut off on its way. */
export function readLink(hash: string): Run | null {
  const p = new URLSearchParams(hash.replace(/^#/, '')), q = (p.get('q') ?? '').trim(), seed = p.get('s') ?? '', max = Number(p.get('m')), f = p.get('f') ?? '', w = p.get('w') ?? '';
  if (!q || q.length > LONGEST || !/^[\w-]{1,64}$/.test(seed) || !Number.isInteger(max) || max < 1 || max > 200) return null;
  if (!/^[\w-]{43}$/.test(f) || !/^([\w-]{2})+$/.test(w) || w.length > 2 * WORDS) return null;
  const print = unpack(f);
  if (pack(print) !== f) return null;
  return { q, seed, max, print, told: p.get('i') === '2' ? 'plain' : 'first', marks: w.match(/../g)!.map(([a, b]) => ({ wide: A.indexOf(a), check: A.indexOf(b) })) };
}

/** Twelve letters nobody chose. */
export const newSeed = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => A[b & 63]).join('');

/** How wide words are in the site's own type, in em, so a bar takes the room its word will need. */
export function rulerOf(): (word: string) => number {
  const c = document.createElement('canvas').getContext('2d');
  if (!c) return (w) => w.length * 0.52;
  c.font = `500 100px ${getComputedStyle(document.body).fontFamily}`;
  return (w) => c.measureText(w).width / 100 - 0.018 * w.length;
}

/** The longest question a post carries whole; a longer one is cut at a word. */
const POSTED = 100;
/** A post on X with the question and the link that has the model write the same answer again. */
export function postOf(asked: string, link: string): string {
  const cut = asked.length <= POSTED ? asked : `${asked.slice(0, POSTED).replace(/\s+\S*$/, '')}…`;
  const text = `Asked the open model @quorumchamber splits across ordinary machines:\n\n“${cut}”\n\nOpen the link and it writes the same answer again, word for word.`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`;
}
