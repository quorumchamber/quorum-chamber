// How long visitors' computers need for the 600 expert calls of one GLM-5.2 word. A browser times itself on a made-up expert
// (web/src/lib/trial.ts) and says how long it took and what kind of computer it is. Both are counted into a row of bins and
// forgotten, so there is nothing here that belongs to anybody.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody } from '../http.ts';

export const KINDS = ['mac', 'windows', 'linux', 'iphone', 'ipad', 'android', 'other'] as const;
export type Kind = (typeof KINDS)[number];
/** The first bin starts at ten milliseconds and there are sixteen for every factor of ten, so the last one ends at a hundred seconds. */
export const FIRST_MS = 10, PER_TEN = 16, BINS = 64;
/** Counts by kind of computer, bin after bin. */
export type Paces = Partial<Record<Kind, number[]>>;

/** More than this many a minute isn't people. They still hear where they stand, and aren't counted. */
const MOST_A_MINUTE = 60, SLOWEST_MS = 600_000;
export const binOf = (ms: number) => Math.min(BINS - 1, Math.max(0, Math.floor(PER_TEN * Math.log10(ms / FIRST_MS))));
export const wellPaced = (p: unknown): p is Paces => !!p && typeof p === 'object' && Object.entries(p).every(([k, v]) => (KINDS as readonly string[]).includes(k) && Array.isArray(v) && v.length === BINS && v.every((n) => Number.isSafeInteger(n) && n >= 0));
export const countOf = (p: Paces) => Object.values(p).reduce((sum, v) => sum + v.reduce((a, b) => a + b, 0), 0);

export class Pace {
  readonly by: Paces;
  private minute = 0;
  private lately = 0;

  constructor(before?: Paces, private readonly clock: () => number = Date.now) {
    this.by = wellPaced(before) ? (Object.fromEntries(Object.entries(before).map(([k, v]) => [k, [...v]])) as Paces) : {};
  }

  view() { return { done: countOf(this.by) }; }
  board() { return { ...this.view(), firstMs: FIRST_MS, perTen: PER_TEN, bins: BINS, by: this.by }; }

  /** Where a time stands among the ones before it, and then counts it unless `quiet`. Null for a time no computer has. */
  take(ms: unknown, kind: unknown, quiet = false) {
    if (typeof ms !== 'number' || !(ms > 0) || ms > SLOWEST_MS) return null;
    const bin = binOf(ms), k = (KINDS as readonly unknown[]).includes(kind) ? (kind as Kind) : 'other';
    const others = countOf(this.by), slower = Object.values(this.by).reduce((sum, v) => sum + v.slice(bin + 1).reduce((a, b) => a + b, 0), 0);
    const now = Math.floor(this.clock() / 60_000);
    if (now !== this.minute) { this.minute = now; this.lately = 0; }
    const counted = !quiet && this.lately < MOST_A_MINUTE;
    if (counted) { this.lately++; (this.by[k] ??= new Array<number>(BINS).fill(0))[bin]++; }
    return { others, slower, counted };
  }
}

/** Its address on the floor: GET shows the bins, POST adds a time. True when the request was for it. */
export async function paceDoor(req: IncomingMessage, res: ServerResponse, path: string, p: Pace): Promise<boolean> {
  if (path !== '/v1/pace') return false;
  if (req.method === 'GET') {
    res.setHeader('cache-control', 'public, max-age=5');
    json(res, 200, p.board());
    return true;
  }
  if (req.method !== 'POST') return false;
  let b: { ms?: unknown; kind?: unknown; quiet?: unknown };
  try { b = JSON.parse((await readBody(req, 256)).toString('utf8')) ?? {}; } catch { json(res, 400, { error: 'body must be JSON' }); return true; }
  const so = p.take(b.ms, b.kind, b.quiet === true);
  json(res, so ? 200 : 400, so ?? { error: 'ms has to be the time in milliseconds' });
  return true;
}
