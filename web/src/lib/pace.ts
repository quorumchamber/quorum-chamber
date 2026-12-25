// How long computers need for the 600 expert calls of one GLM-5.2 word: what the floor has counted (node/src/real/pace.ts),
// and the link that carries somebody's time.
import { FLOOR } from './floor.ts';

export const NAMES = { mac: ['Mac', 'Macs'], windows: ['Windows PC', 'Windows PCs'], linux: ['Linux computer', 'Linux computers'], iphone: ['iPhone', 'iPhones'], ipad: ['iPad', 'iPads'], android: ['Android phone', 'Android phones'], other: ['computer', 'others'] } as const;
export type Kind = keyof typeof NAMES;
const FIRST_MS = 10, PER_TEN = 16, BINS = 64;
/** The time a bin starts at, in milliseconds. */
export const startOf = (bin: number) => FIRST_MS * 10 ** (bin / PER_TEN);
export const binOf = (ms: number) => Math.min(BINS - 1, Math.max(0, Math.floor(PER_TEN * Math.log10(ms / FIRST_MS))));

/** An iPad says it's a Mac, but no Mac has a touch screen. */
export const kindOf = (ua: string, touch: number): Kind => (/iPhone/.test(ua) ? 'iphone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1) ? 'ipad' : /Android/.test(ua) ? 'android' : /Macintosh/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'windows' : /Linux/.test(ua) ? 'linux' : 'other');

export type Board = { done: number; all: number[]; by: Partial<Record<Kind, number[]>> };
export function readBoard(v: unknown): Board | null {
  const by = (v as { by?: unknown } | null)?.by;
  if (!by || typeof by !== 'object') return null;
  const kinds = Object.entries(by).filter((e): e is [Kind, number[]] => e[0] in NAMES && Array.isArray(e[1]) && e[1].length === BINS), all = Array.from({ length: BINS }, (_, i) => kinds.reduce((sum, [, x]) => sum + x[i], 0));
  return { done: all.reduce((a, b) => a + b, 0), all, by: Object.fromEntries(kinds) };
}
/** The time in the middle of all of them, in milliseconds. */
export function middle(bins: readonly number[]): number {
  const half = bins.reduce((a, b) => a + b, 0) / 2;
  let sum = 0;
  for (let i = 0; i < bins.length; i++) { if (sum + bins[i] >= half && bins[i]) return startOf(i + (half - sum) / bins[i]); sum += bins[i]; }
  return 0;
}

export const board = () => fetch(`${FLOOR}/v1/pace`).then(async (r) => (r.ok ? readBoard(await r.json()) : null)).catch(() => null);
/** `quiet`: this browser was counted before, or it is one of our own checks. */
export const tellPace = (ms: number, kind: Kind, quiet: boolean) => fetch(`${FLOOR}/v1/pace`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ms: Math.round(ms * 10) / 10, kind, quiet }) }).then(async (r) => (r.ok ? ((await r.json()) as { others: number; slower: number; counted: boolean }) : null)).catch(() => null);

/** /fast/13/ is 0.13 seconds and /fast/114/ is 2.4: hundredths below a second, then tenths. web/devtools/doors.mjs writes a page for each. */
export const DIAL = 191;
export const dial = (secs: number) => { const n = Math.round(secs * 100); return n < 100 ? n : Math.min(DIAL - 1, 100 + Math.round((secs - 1) * 10)); };
export const onDial = (n: number) => (n === 0 ? 'under 0.01' : n < 100 ? (n / 100).toFixed(2) : n < DIAL - 1 ? (1 + (n - 100) / 10).toFixed(1) : 'over 10');
/** The time of whoever sent the link, from `?than=13`. */
export const than = (query: string): number | null => { const v = new URLSearchParams(query).get('than'); return v && /^\d{1,3}$/.test(v) && Number(v) < DIAL ? Number(v) : null; };
