// People who sit down for a few minutes with nothing: no wallet, no tokens, no install. While at least one of them is here,
// the demo reads a book out loud. Its own machines answer first, as for anybody's question, and every guest is sent the calls
// of a seat, or of several from a terminal, and has to come back with the same bytes. Guests only ever see the book, never a question somebody asked.
import { createHash, randomBytes } from 'node:crypto';
import type { Out } from '../http.ts';
import type { QBatch } from './arena.ts';
import type { ExpertJob } from './moe.ts';
import { Mural, type Kept } from './mural.ts';

/** Hears a finished layer. `tok` in a job is the place of the token in the part being read. */
export type Note = (x: QBatch, jobs: ExpertJob[], outs: Float32Array[]) => void;
export type GuestsOptions = {
  title: string;
  /** The whole book, as the model reads it. */
  tokens: number[];
  /** Gives the text of token after token. */
  say: () => (token: number) => string;
  /** Reads these after the ones before. `first` starts on a clean memory. */
  read: (tokens: number[], first: boolean, note: Note) => Promise<unknown>;
  /** True while a person is being answered or waiting to be. */
  busy: () => boolean;
  seats: number;
  everyMs?: number;
  most?: number;
  memory?: number;
  random?: () => number;
  clock?: () => number;
};
/** What somebody asked for: seats by their numbers, or how many. `computer`: from a terminal and not a page. `look`: only to hear the book and which words call a seat, as on the front page. They take nobody's chair and can't answer. `by`: the seat of the friend whose link brought them. `test`: one of our own checks. It sits like anybody, and neither counts nor colors. */
export type Wish = { seats?: number[]; count?: number; computer?: boolean; look?: boolean; by?: number; test?: boolean };

/** Tokens read at once, and how often. About three words a second, which a person can follow. */
export const PART = 8, EVERY_MS = 2_000;
/** Tokens read before anybody comes, to know which seats the book calls. */
export const WARM = 160;
/** Words a new guest is shown from before they came. */
const BEHIND = 48;
/** Answers waited for from one guest. One that falls further behind has gone. */
const DUE = 512;
/** A guest without a wish gets one of these seats, the ones the book calls for about a third of its tokens. Often enough to watch, and still a part of the text and not all of it. */
const LIVELY = 24, THIRD = 0.35;
/** Once somebody is on each of those, the next ones to come get other seats nobody is on, as long as the book calls them this often: twice a minute or so. */
const LEAST = 0.03;
/** Seats one computer may take. */
export const MOST_SEATS = 32;
/** The most people here at one time, and the most seats they had between them. */
export type Most = { people: number; seats: number };
/** A stretch with fewer bare words than this part of its tokens is passed over while there is a barer one. */
const BARE = 0.02;
/** How long a guest is new, and how many seats of the others are sent calls in one go. */
export const NEW_MS = 10 * 60_000, LONG_SEATS = 6;

type Guest = { id: string; seats: number[]; by: number | null; test: boolean; computer: boolean; look: boolean; since: number; out: Out; due: Map<number, { right: string; tok: number; seat: number }>; answered: number; same: number };

export const printOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const bytesOf = (a: Float32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
/** A token's vector the way a seat takes it: a float64 scale, then its integers. */
export function vectorOf(x: QBatch, tok: number): Buffer {
  const b = Buffer.alloc(8 + x.n * 2);
  b.writeDoubleLE(x.scale[tok], 0);
  for (let i = 0, from = tok * x.n; i < x.n; i++) b.writeInt16LE(x.q[from + i], 8 + i * 2);
  return b;
}

export class Guests {
  /** Guests who answered at least once, and what all of them answered. */
  sat = 0;
  answered = 0;
  same = 0;
  /** Tokens read since this began. A token keeps this number for every guest. */
  private read = 0;
  private at = 0;
  private kept = 0;
  private calls = 0;
  /** How often the book called each seat, and in how many tokens. */
  private readonly called: number[];
  private heard = 0;
  private warming: Promise<void> | null = null;
  private readonly here = new Map<string, Guest>();
  private behind: string[] = [];
  private say: (token: number) => string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waiting = false;
  private turnOf = 0;
  private closed = false;
  most: Most = { people: 0, seats: 0 };
  /** The seats with somebody on them, as everybody here was last told. Null once somebody came who wasn't told. */
  private told: number[] | null = null;
  readonly mural: Mural;

  constructor(readonly o: GuestsOptions, before?: { sat: number; answered: number; same: number; most?: Most; book?: Kept }) {
    if (before) ({ sat: this.sat, answered: this.answered, same: this.same, most: this.most = this.most } = before);
    this.mural = new Mural(o.tokens, o.say(), before?.book);
    if (before?.book?.words === this.mural.words && before.book.at < o.tokens.length) this.at = before.book.at;
    this.say = o.say();
    this.called = new Array<number>(o.seats).fill(0);
  }

  /** Everybody the book is read to. */
  get around() { return this.here.size; }
  /** Those whose computer answers. Somebody may look on first and sit down later. */
  get now() { let n = 0; for (const g of this.here.values()) if (g.answered) n++; return n; }
  /** Guest chairs and places to listen from are counted apart, so that a busy front page never keeps anybody from sitting down. */
  full(look = false) { let n = 0; for (const g of this.here.values()) if (g.look === look) n++; return n >= (this.o.most ?? 200) * (look ? 2 : 1); }
  /** The seats of those whose computer answers, in order. */
  private taken(): number[] { return [...new Set([...this.here.values()].flatMap((g) => (g.answered ? g.seats : [])))].sort((a, b) => a - b); }
  /** `computers` of them came from a terminal, and `seats` is how many different ones they answer for. */
  view() {
    const at = [...this.here.values()].filter((g) => g.answered);
    return { title: this.o.title, now: at.length, computers: at.filter((g) => g.computer).length, seats: this.taken().length, sat: this.sat, answered: this.answered, same: this.same, most: { ...this.most }, book: { words: this.mural.words, done: this.mural.done, at: this.at } };
  }
  /** Tells everybody which seats have somebody on them, when that is not what they were told before. */
  private tellRoom() {
    const seats = this.taken(), { told } = this;
    if (told && seats.length === told.length && seats.every((s, i) => s === told[i])) return;
    this.told = seats;
    for (const g of this.here.values()) g.out.event('room', { now: this.now, seats });
  }
  /** Somebody just began to answer. Whoever gave them their link hears where they sit, and they hear who came by theirs and is here already, as after a broken connection. */
  private tellFriends(g: Guest) {
    for (const o of this.here.values()) {
      if (o === g || o.look || !o.answered) continue;
      if (g.by !== null && o.seats.includes(g.by)) o.out.event('friend', { seat: g.seats[0] });
      if (o.by !== null && g.seats.includes(o.by)) g.out.event('friend', { seat: o.seats[0] });
    }
  }
  private clock() { return (this.o.clock ?? Date.now)(); }

  /** The part of the book's tokens that call a seat, 0 to 1. */
  private often(seat: number) { return this.heard ? this.called[seat] / this.heard : 0; }

  /** Reads the beginning once to nobody, so that the first guest gets a seat the book calls. */
  warm(tokens = WARM): Promise<void> {
    return (this.warming ??= (async () => {
      for (let at = 0; at < Math.min(tokens, this.o.tokens.length) && !this.closed; at += PART) {
        const part = this.o.tokens.slice(at, at + PART);
        await this.o.read(part, at === 0, (_x, jobs) => this.count(jobs));
        this.heard += part.length;
      }
    })().catch((e: Error) => console.error('reading ahead for guests:', e.message)));
  }
  private count(jobs: ExpertJob[]) { for (const j of jobs) this.called[j.seat]++; }

  /** `count` lively seats, the ones with the fewest guests on them first. */
  private pick(count: number): number[] {
    const { seats, random = Math.random } = this.o, on = new Map<number, number>(), off = (s: number) => Math.abs(this.often(s) - THIRD);
    for (const g of this.here.values()) if (!g.look) for (const s of g.seats) on.set(s, (on.get(s) ?? 0) + 1);
    const all = Array.from({ length: seats }, (_, i) => i), heard = all.filter((s) => this.called[s]).sort((a, b) => off(a) - off(b) || a - b), pool = heard.slice(0, Math.max(LIVELY, count));
    if (pool.filter((s) => !on.has(s)).length < count) pool.push(...heard.slice(pool.length).filter((s) => !on.has(s) && this.often(s) >= LEAST).slice(0, Math.max(LIVELY, count)));
    const luck = new Map((heard.length ? pool : all).map((s) => [s, random()]));
    return [...luck.keys()].sort((a, b) => (on.get(a) ?? 0) - (on.get(b) ?? 0) || luck.get(a)! - luck.get(b)!).slice(0, count);
  }

  /** Takes a guest in, on the seat they asked for or on lively ones. Returns what to do when they go. */
  join(out: Out, wish: Wish = {}): () => void {
    const seats = wish.seats?.length ? [...new Set(wish.seats)] : this.pick(wish.count ?? 1);
    const g: Guest = { id: randomBytes(12).toString('hex'), seats, by: wish.by ?? null, test: !!wish.test, computer: !!wish.computer, look: !!wish.look, since: this.clock(), out, due: new Map(), answered: 0, same: 0 };
    this.here.set(g.id, g);
    out.event('seat', { id: g.id, seat: seats[0], seats, often: Math.round(this.often(seats[0]) * 1000) / 1000, title: this.o.title, now: this.now, from: this.read - this.behind.length, words: this.behind });
    this.told = null;
    if (this.waiting) out.event('wait', {});
    this.wake();
    return () => { this.here.delete(g.id); };
  }

  /** Who is sent calls this time. Everybody new is; those who have been here a while take turns, so that a hundred computers left on all night cost no more to talk to than a few. */
  private served(): Set<Guest> {
    const now = this.clock(), all = [...this.here.values()].filter((g) => !g.look), long = all.filter((g) => now - g.since > NEW_MS), out = new Set(all.filter((g) => now - g.since <= NEW_MS));
    for (let room = LONG_SEATS, i = 0; i < long.length && room > 0; i++) { const g = long[(this.turnOf + i) % long.length]; out.add(g); room -= g.seats.length; if (room <= 0) this.turnOf = (this.turnOf + i + 1) % long.length; }
    return out;
  }

  /** What a guest worked out: the number of a call and the fingerprint of its answer. Null for somebody who isn't here. */
  take(id: string, got: readonly (readonly [number, string])[]): { answered: number; same: number; words?: number[] } | null {
    const g = this.here.get(id);
    if (!g) return null;
    const words: number[] = [];
    for (const [k, print] of got) {
      const due = g.due.get(k);
      if (!due) continue;
      g.due.delete(k);
      const right = due.right === print;
      if (!g.answered++) { if (!g.test) this.sat++; this.tellFriends(g); }
      if (right) g.same++;
      if (g.test) continue;
      this.answered++;
      if (!right) continue;
      this.same++;
      const word = this.mural.paint(due.tok, due.seat);
      if (word >= 0) words.push(word);
    }
    if (!g.test) this.most = { people: Math.max(this.most.people, this.now), seats: Math.max(this.most.seats, this.taken().length) };
    return { answered: g.answered, same: g.same, ...(words.length && { words }) };
  }

  private wake() {
    if (this.timer || this.closed) return;
    const go = async () => {
      await this.warming;
      const began = performance.now(), every = this.o.everyMs ?? EVERY_MS;
      await this.turn().catch((e: Error) => console.error('reading to guests:', e.message));
      this.timer = this.around && !this.closed ? setTimeout(() => void go(), Math.max(every / 8, every - (performance.now() - began))) : null;
      this.timer?.unref();
    };
    this.timer = setTimeout(() => void go(), 0);
  }

  /** Where to begin on a clean memory: here, or the next stretch with words nobody has worked on yet. */
  private barest(): number {
    const { tokens, memory = 512 } = this.o;
    for (let gone = 0, at = this.at; gone < tokens.length; gone += memory, at = at + memory < tokens.length ? at + memory : 0) if (this.mural.bare(at, at + memory) > memory * BARE) return at;
    return this.at;
  }

  /** Reads the next few words to whoever is here, unless a person is waiting for an answer. Returns the tokens read. */
  async turn(): Promise<number> {
    const { o } = this;
    if (!this.around) return 0;
    if (o.busy()) {
      if (!this.waiting) for (const g of this.here.values()) g.out.event('wait', {});
      this.waiting = true;
      return 0;
    }
    this.waiting = false;
    const first = this.at === 0 || this.kept + PART > (o.memory ?? 512);
    if (first) this.at = this.barest();
    const at = this.at, part = o.tokens.slice(at, at + PART);
    const on = new Map<number, Guest[]>(), calls = new Map<Guest, [number, number, string, number][]>(), lit: [number, number][] = [];
    for (const g of [...this.served(), ...[...this.here.values()].filter((v) => v.look)]) for (const s of g.seats) on.set(s, [...(on.get(s) ?? []), g]);
    await o.read(part, first, (x, jobs, outs) => {
      this.count(jobs);
      jobs.forEach(({ seat, tok }, i) => {
        const all = on.get(seat), who = all?.filter((g) => !g.look);
        for (const g of all ?? []) if (g.look) calls.set(g, [...(calls.get(g) ?? []), [0, tok, '', seat]]);
        if (!who?.length) return;
        if (who.some((g) => g.answered)) lit.push([tok, seat]);
        const k = ++this.calls, right = printOf(bytesOf(outs[i])), vector = vectorOf(x, tok).toString('base64');
        for (const g of who) { g.due.set(k, { right, tok: at + tok, seat }); calls.set(g, [...(calls.get(g) ?? []), [k, tok, vector, seat]]); }
      });
    });
    this.heard += part.length;
    const words = part.map((t) => this.say(t)), from = this.read;
    this.read += part.length;
    this.at = (this.at + part.length) % o.tokens.length;
    this.kept = (first ? 0 : this.kept) + part.length;
    this.behind = [...this.behind, ...words].slice(-BEHIND);
    const now = this.now;
    this.tellRoom();
    for (const g of this.here.values()) {
      if (g.due.size > DUE * Math.ceil(g.seats.length / 8)) { g.out.end(); this.here.delete(g.id); continue; }
      // Somebody who came while this was being read hears the words. Their calls start with the next ones.
      // `room`: which words went to the seats of others, without what they were sent.
      const room = lit.filter(([, seat]) => !g.seats.includes(seat));
      g.out.event('read', { from, words, calls: calls.get(g) ?? [], now, on: Array.from(this.mural.wordOf.subarray(at, at + part.length)), ...(room.length && { room }) });
    }
    return part.length;
  }

  close() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    for (const g of this.here.values()) g.out.end();
    this.here.clear();
  }
}
