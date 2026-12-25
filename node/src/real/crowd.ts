// The 600 experts GLM-5.2 asked to find one word, each to be answered again by somebody's browser. The word was worked out
// once, on a machine we rented (devtools/glm-word.ts), and what every layer sent its experts was kept. A browser loads one of
// those experts from the published files, gets the same question, and has to come back with the fingerprint of the same bytes.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody } from '../http.ts';

/** `experts`: which ones the word asked, one byte each, layer after layer. `right`: the first eight bytes of the SHA-256 of what each answered. Both base64. */
export type WordFile = { text: string; word: string; first: number; per: number; layers: number; top: number; vector: number; experts: string; right: string; run: string | null };
/** Three letters for each expert, in order: three spaces while nobody has answered it, `---` when whoever did left no initials. */
export type Cells = string;

const OPEN = '   ', UNSIGNED = '---', LEASE_MS = 10 * 60_000, MOST = 4_000;
const RUDE = new Set('ASS FAG KKK NIG NGR CUM TIT SEX FUK FUC FUQ FCK FKU FKN CNT KNT DIK DIC DCK COK COC JAP KYS JEW GAY HOE SLT RAP PIS NAZ HIV KIK SPC TWT VAG ANL BJS XXX DIE KIL PDO SHT CLT WOP GYP GOY FAP'.split(' '));
/** Initials as an arcade game takes them: three letters or digits. Null for anything else. */
export const initials = (v: unknown): string | null => { const t = typeof v === 'string' ? v.trim().toUpperCase() : ''; return /^[A-Z0-9]{3}$/.test(t) && !RUDE.has(t) ? t : null; };

export const wellKept = (cells: unknown, of: number): cells is Cells => typeof cells === 'string' && cells.length === of * 3 && /^(?: {3}|---|[A-Z0-9]{3})*$/.test(cells);
/** Two savings of the same word: an expert that was answered in either stays answered, with the initials of the older one first. */
export function both(older: Cells | undefined, newer: Cells): Cells {
  if (older?.length !== newer.length) return newer;
  let out = '';
  for (let i = 0; i < newer.length; i += 3) { const a = older.slice(i, i + 3), b = newer.slice(i, i + 3); out += a === OPEN || (a === UNSIGNED && b !== OPEN) ? b : a; }
  return out;
}

type Lease = { at: number; since: number; test: boolean; first: boolean };

export class Crowd {
  readonly of: number;
  private readonly cells: string[];
  private readonly out = new Map<string, Lease>();
  private readonly experts: Buffer;
  private readonly right: Buffer;

  constructor(readonly f: WordFile, private readonly asked: Buffer, before?: Cells, private readonly clock: () => number = Date.now) {
    this.of = f.layers * f.top;
    this.experts = Buffer.from(f.experts, 'base64');
    this.right = Buffer.from(f.right, 'base64');
    if (this.experts.length !== this.of || this.right.length !== this.of * 8 || asked.length !== f.layers * f.vector) throw new Error('the word is not whole');
    this.cells = Array.from({ length: this.of }, (_, i) => (wellKept(before, this.of) ? before.slice(i * 3, i * 3 + 3) : OPEN));
  }

  static read(path: string, before?: Cells) { return new Crowd(JSON.parse(readFileSync(path, 'utf8')) as WordFile, readFileSync(path.replace(/\.json$/, '.bin')), before); }

  get done() { return this.cells.reduce((n, c) => n + Number(c !== OPEN), 0); }
  get kept(): Cells { return this.cells.join(''); }
  view() { return { word: this.f.word, of: this.of, done: this.done }; }
  /** Everything a page shows. `busy`: experts that are being loaded by somebody right now. */
  board() { this.tidy(); return { ...this.view(), cells: this.kept, experts: this.f.experts, busy: [...new Set([...this.out.values()].filter((l) => !l.test && this.cells[l.at] === OPEN).map((l) => l.at))] }; }

  private tidy() {
    const old = this.clock() - LEASE_MS;
    for (const [id, l] of this.out) if (l.since < old || this.out.size > MOST) this.out.delete(id);
  }

  /** The next expert on the word's way through the model that nobody has or is loading. When all of them are being loaded, the one that was given out first, in case that browser was closed. */
  take(test = false) {
    this.tidy();
    const given = new Map<number, number>(), open = this.cells.flatMap((c, i) => (c === OPEN ? [i] : []));
    for (const l of this.out.values()) if (!l.test) given.set(l.at, l.since);
    const at = open.find((i) => !given.has(i)) ?? open.sort((a, b) => given.get(a)! - given.get(b)!)[0] ?? randomBytes(4).readUInt32LE() % this.of, layer = Math.floor(at / this.f.top), expert = this.experts[at];
    const id = randomBytes(12).toString('hex');
    this.out.set(id, { at, since: this.clock(), test, first: false });
    return { id, at, layer: this.f.first + layer, expert, seat: layer * this.f.per + expert, asked: this.asked.subarray(layer * this.f.vector, (layer + 1) * this.f.vector).toString('base64') };
  }

  /** `print`: the first eight bytes of the SHA-256 of the answer, in hex. Null for somebody who took nothing, or too long ago. */
  finish(id: string, print: string) {
    const l = this.out.get(id);
    if (!l) return null;
    l.since = this.clock();
    const same = this.right.subarray(l.at * 8, l.at * 8 + 8).toString('hex') === print;
    if (same && !l.test && this.cells[l.at] === OPEN) { this.cells[l.at] = UNSIGNED; l.first = true; }
    return { same, first: l.first, done: this.done };
  }

  /** Leaves initials on the expert somebody was the first to answer, once. */
  sign(id: string, name: unknown) {
    const l = this.out.get(id), mark = initials(name);
    if (!l) return null;
    const ok = mark !== null && (l.test || (l.first && this.cells[l.at] === UNSIGNED));
    if (ok && !l.test) this.cells[l.at] = mark;
    return { ok, name: ok ? mark : null };
  }
}

/** Its four addresses on the floor. True when the request was for one of them. */
export async function crowdDoor(req: IncomingMessage, res: ServerResponse, path: string, c: Crowd): Promise<boolean> {
  const m = /^\/v1\/600(?:\/(take|done|sign))?$/.exec(path);
  if (!m) return false;
  if (!m[1]) {
    if (req.method !== 'GET') return false;
    res.setHeader('cache-control', 'public, max-age=3');
    json(res, 200, c.board());
    return true;
  }
  if (req.method !== 'POST') return false;
  let b: { test?: unknown; id?: unknown; print?: unknown; name?: unknown };
  try { b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') ?? {}; } catch { json(res, 400, { error: 'body must be JSON' }); return true; }
  const so = m[1] === 'take' ? c.take(b.test === true) : m[1] === 'done' ? c.finish(String(b.id), String(b.print)) : c.sign(String(b.id), b.name);
  json(res, so ? 200 : 404, so ?? { error: 'that expert was given out too long ago; take another' });
  return true;
}
