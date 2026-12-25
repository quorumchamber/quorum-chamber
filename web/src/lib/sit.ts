// Sitting in for a while without a wallet: the floor reads a book out loud and sends this browser the calls of one seat
// (node/src/real/guests.ts). This file turns what it sends into words on a page, and a call into the fingerprint of its answer.
import { FLOOR, told } from './floor.ts';
import { OLMOE, type MoeSeats } from './moe.ts';

/** `at`: the token's place in `words`. The last is the vector, base64. */
export type Call = [k: number, at: number, x: string];
/** `often`: the part of the book's tokens that call the seat. */
export type Taken = { id: string; seat: number; often: number; title: string; now: number; from: number; words: string[] };
export type Part = { from: number; words: string[]; calls: Call[]; now: number };
/** The seats somebody's computer answers for right now, and how many people that is. */
export type Room = { now: number; seats: number[] };
export type Hears = { seat?: (d: Taken) => void; read?: (d: Part) => void; room?: (d: Room) => void; wait?: () => void };

export const SEATS = OLMOE.layers * OLMOE.experts;
/** The root of every seat's fingerprint, as model 3 has it on Solana. */
export const ROOT = Uint8Array.from('15d884bc77f7db4b227319a0b7019b80dfd88d328b95ebb771d4532dc8bb0842'.match(/../g)!, (h) => parseInt(h, 16));

/** `look`: only to hear the words and which of them call the seat. Those calls have no vector. */
export const listen = (seat: number | null, on: Hears, signal: AbortSignal, look = false) => told('sit', { ...(seat !== null && { seat }), ...(look && { look }) }, on, signal);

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

/** Tells the floor what this browser worked out. Null when it no longer knows us. */
export async function report(id: string, got: [number, string][]): Promise<{ answered: number; same: number } | null> {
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
export function wish(search: string): { seat: number | null; by: number | null } {
  const q = new URLSearchParams(search);
  return { seat: whole(q.get('seat')), by: whole(q.get('by')) };
}
