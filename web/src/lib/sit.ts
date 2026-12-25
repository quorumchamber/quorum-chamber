// Sitting in for a while without a wallet: the floor reads a book out loud and sends this browser the calls of one seat
// (node/src/real/guests.ts). This file turns what it sends into words on a page, and a call into the fingerprint of its answer.
import { FLOOR, told } from './floor.ts';
import { OLMOE, type MoeSeats } from './moe.ts';

/** `at`: the token's place in `words`. The last is the vector, base64. */
export type Call = [k: number, at: number, x: string];
/** `often`: the part of the book's tokens that call the seat. */
export type Taken = { id: string; seat: number; often: number; title: string; now: number; from: number; words: string[] };
/** `room`: tokens of `words` that went to the seats of others here, and to which seat. */
export type Part = { from: number; words: string[]; calls: Call[]; now: number; room?: [at: number, seat: number][]; /** Which word of the whole book each token is in, or -1. */ on?: number[] };
/** The seats somebody's computer answers for right now, and how many people that is. */
export type Room = { now: number; seats: number[] };
/** `friend`: whoever opened the link of this seat sits in `seat` now. */
export type Hears = { seat?: (d: Taken) => void; read?: (d: Part) => void; room?: (d: Room) => void; friend?: (d: { seat: number }) => void; wait?: () => void };

/** Words in the strip under the book. */
export const STRIP = 96;
export const SEATS = OLMOE.layers * OLMOE.experts;
/** The root of every seat's fingerprint, as model 3 has it on Solana. */
export const ROOT = Uint8Array.from('15d884bc77f7db4b227319a0b7019b80dfd88d328b95ebb771d4532dc8bb0842'.match(/../g)!, (h) => parseInt(h, 16));

/** `look`: only to hear the words and which of them call the seat. Those calls have no vector. `by`: the seat of the friend whose link was opened, who then hears that somebody came. `test`: one of our own checks, which is not counted. */
export const listen = (seat: number | null, on: Hears, signal: AbortSignal, { look = false, by = null, test = false }: { look?: boolean; by?: number | null; test?: boolean } = {}) => told('sit', { ...(seat !== null && { seat }), ...(look && { look }), ...(by !== null && { by }), ...(test && { test }) }, on, signal);

/** Works a call out and gives the fingerprint the floor compares: the first eight bytes of its SHA-256. */
export async function work(held: Pick<MoeSeats, 'answer'>, seat: number, [k, , x]: Call): Promise<[number, string] | null> {
  const out = held.answer([seat], Uint8Array.from(atob(x), (c) => c.charCodeAt(0)));
  if (!out) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', out));
  return [k, Array.from(h.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')];
}

/** What to say when others sat down since `before`. Null when nobody did, or when the room is heard of for the first time. */
export function arrived(before: Room | null, after: Room, own: number | null): string | null {
  const come = before ? after.seats.filter((s) => s !== own && !before.seats.includes(s)) : [], n = (v: number) => v.toLocaleString('en-US');
  if (!come.length) return null;
  return come.length === 1 ? `Somebody just sat down in seat ${n(come[0])}.` : `Seat ${n(come[0])} and ${n(come.length - 1)} more just filled.`;
}

/** The part of the book's words that so many people in lively seats work on between them. Heard on 2026-12-25: 1,205 words, the 22 seats it gave out. */
export const REACH = { two: 68, four: 89 };

/** Colors for the others in the room. A seat's own color is a cool one, so theirs are warm. The last is for everybody past the first four. */
export const WARM = ['#ffc44d', '#ff6f5e', '#ff9ee0', '#fff3b8', '#bfae9b'];
/** The color of somebody else's seat. It keeps the one it got, and one that a seat who left had goes to the next to come. */
export function tint(got: Map<number, number>, here: Iterable<number>, seat: number): string {
  let i = got.get(seat);
  if (i === undefined) {
    const taken = new Set([...here].filter((s) => s !== seat).map((s) => got.get(s)));
    i = WARM.findIndex((_, k) => k === WARM.length - 1 || !taken.has(k));
    got.set(seat, i);
  }
  return WARM[i];
}

/** A word can go to several people's seats and has one color. It gets that of whoever has the fewest so far, or somebody's work would never show. `did` counts them. */
export function share(room: readonly (readonly [at: number, seat: number])[], did: Map<number, number>): [at: number, seat: number][] {
  const by = new Map<number, number[]>();
  for (const [at, seat] of room) by.set(at, [...(by.get(at) ?? []), seat]);
  return [...by].map(([at, seats]) => {
    const seat = seats.reduce((a, b) => ((did.get(b) ?? 0) < (did.get(a) ?? 0) ? b : a));
    did.set(seat, (did.get(seat) ?? 0) + 1);
    return [at, seat];
  });
}

/** The latest words read since `since`, and for each the seat that worked on it: this browser's own if it did, else somebody else's, else null. `mine` and `all` are parts of them, 0 to 1. */
export type Cover = { seats: (number | null)[]; mine: number; all: number };
export function cover(words: readonly Word[], since: number, own: number | null, done: ReadonlySet<number>, room: ReadonlyMap<number, number>, most = STRIP): Cover {
  const seats = words.filter((w) => w.from >= since).slice(-most).map((w) => {
    let other: number | null = null;
    for (let t = w.from; t < w.to; t++) { if (own !== null && done.has(t)) return own; other ??= room.get(t) ?? null; }
    return other;
  });
  const part = (is: (s: number | null) => boolean) => (seats.length ? seats.filter(is).length / seats.length : 0);
  return { seats, mine: part((s) => s !== null && s === own), all: part((s) => s !== null) };
}

/** The whole book: for each word the seat that first worked on it plus one, 0 for nobody. Null when the floor has no book. */
export async function book(): Promise<Uint16Array | null> {
  const r = await fetch(`${FLOOR}/v1/book`).catch(() => null);
  if (!r?.ok) return null;
  const v = new DataView(await r.arrayBuffer());
  return Uint16Array.from({ length: v.byteLength >> 1 }, (_, i) => v.getUint16(i * 2, true));
}
const MINE = 'quorum.book';
const kept = (): number[] => { try { return (localStorage.getItem(MINE) ?? '').split(' ').filter((w) => /^\d+$/.test(w)).map(Number); } catch { return []; } };
/** Keeps on this computer which words of the book it colored, with those of earlier visits, so that they are still in white the next time. Only the numbers of the words. */
export function remember(words: Iterable<number>) { try { localStorage.setItem(MINE, [...new Set([...kept(), ...words])].join(' ')); } catch { /* A private window may not keep anything. */ } }
/** The words this computer colored before, of those that still have a color. */
export const mineOf = (by: Uint16Array): number[] => kept().filter((w) => by[w]);
/** 0.4%, 3.1%, 27%. Never 0% once there is one, and never 100% before the last. */
export function part(done: number, all: number): string {
  const p = (done / all) * 100;
  if (!done || done === all) return done ? '100%' : '0%';
  return p < 0.1 ? 'less than 0.1%' : p < 10 ? `${p.toFixed(1)}%` : `${Math.min(99, Math.floor(p))}%`;
}

/** Tells the floor what this browser worked out. `words`: those of the whole book that got their color by it. Null when it no longer knows us. */
export async function report(id: string, got: [number, string][]): Promise<{ answered: number; same: number; words?: number[] } | null> {
  const r = await fetch(`${FLOOR}/v1/sat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, got }) });
  return r.ok ? r.json() : null;
}

/** A word on the page. `from` and `to` are the tokens it is made of. */
export type Word = { from: number; to: number; text: string };
export type Paragraph = { key: number; words: Word[] };

/** Puts tokens together into words and paragraphs. A paragraph ends at an empty line; a word starts where a space does. */
export class Page {
  readonly all: Paragraph[] = [];
  private gap = true;
  private lines = 0;
  /** Paragraphs kept. Older ones scrolled out of sight long ago. */
  constructor(private readonly most = 7) {}

  add(at: number, piece: string) {
    if (!this.all.length) this.all.push({ key: at, words: [] });
    for (const [part] of piece.matchAll(/\s+|\S+/g)) {
      const p = this.all.at(-1)!;
      if (/\S/.test(part)) {
        const last = p.words.at(-1);
        if (last && !this.gap) { last.text += part; last.to = at + 1; } else p.words.push({ from: at, to: at + 1, text: part });
        this.gap = false;
        this.lines = 0;
      } else {
        this.gap = true;
        this.lines += part.split('\n').length - 1;
        if (this.lines > 1 && p.words.length) this.all.push({ key: at + 0.5, words: [] });
      }
    }
    if (this.all.length > this.most) this.all.splice(0, this.all.length - this.most);
  }

  /** The latest words, whole sentences where that can be had, for a picture. */
  tail(most: number): Word[] {
    const w = this.all.flatMap((p) => p.words).slice(-most), end = w.findIndex((x) => /[.!?]["”’']?$/.test(x.text));
    return end >= 0 && end < w.length / 2 ? w.slice(end + 1) : w;
  }
}

const whole = (v: string | null) => (v !== null && /^\d{1,4}$/.test(v) && Number(v) < SEATS ? Number(v) : null);
/** The seat a link asks for, `?seat=926`, and the one a friend sat in, `?by=926`. A friend's guest gets a seat the book calls, like anybody. */
export function wish(search: string): { seat: number | null; by: number | null; test: boolean } {
  const q = new URLSearchParams(search);
  return { seat: whole(q.get('seat')), by: whole(q.get('by')), test: q.has('test') };
}
