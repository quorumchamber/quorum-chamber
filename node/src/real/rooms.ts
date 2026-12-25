// A conversation several people share by a link. Whoever is in it can ask, everybody sees every answer while it is being written,
// and each of them may lend a seat of their own browser: it is sent what that seat was asked for the answers of this room, and
// a word gets the color of the person whose browser came to the same bytes. Our machines answer first, as always, and the
// right bytes stay here. Nothing is written down: a room is gone half an hour after the last person left it.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody, sseOut, type Out } from '../http.ts';
import type { OwnCall } from './own.ts';

export type RoomMsg = { role: 'system' | 'user' | 'assistant'; content: string };
/** What a room needs from the floor. */
export type RoomsOptions = {
  /** Seats the model calls often, the best to lend first. */
  lively: () => readonly number[];
  /** How many seats there are. */
  seats: number;
  /** Puts a question in line. `own`: the seats whose calls the answer's words should come with. Returns what takes it out again. */
  ask: (q: { messages: RoomMsg[]; own: number[]; out: Out; test: boolean }) => () => void;
  /** Why nothing can be asked right now, or null. */
  refuse?: () => { status: number; message: string } | null;
  clock?: () => number;
  /** What an earlier floor had counted. */
  before?: RoomsCount;
};
/** Questions asked in rooms, and the most people who lent a seat in one of them at the same time. Our own checks aren't in it. */
export type RoomsCount = { asked: number; most: number };
type Person = { id: number; me: string; name: string; seat: number; on: boolean; /** One more seat, given while the room is small, and whether their browser holds it yet. */ second: number | null; both: boolean; words: number; calls: number; same: number; test: boolean; out: Out | null; left: number;
  /** Calls their browser has not answered yet, and how many words it would color with them. */ open: number; owed: number };
type Turn = { id: number; by: number; name: string; text: string; said: string[]; /** Who colored each token. */ color: (number | null)[]; state: 'line' | 'writing' | 'done' | 'stopped'; note: string };
/** A call somebody's browser was sent, the right answer, and whether it is theirs to color the token with. */
type Sent = { by: Person; right: string; paints: boolean; word: boolean };

/** The live demo's seats in the order a room gives them out: each one adds the most words the ones before it are not called for. The
 *  busiest seats of all calls won't do, because most of those are for reading a question. Heard on 66 answers given to made-up
 *  groups (devtools/room-seats.py, 2026-12-25): on answers left out of the choice one seat was called for 61 to 78% of the words,
 *  two for 76 to 87%, three for 79 to 92% and four for 87 to 97%. */
export const SPOKEN: readonly number[] = [394, 132, 6, 41, 757, 924, 885, 396, 402, 512, 11, 872, 662, 970, 987, 551, 656, 58, 400, 131, 299, 304, 657, 650, 793, 917, 413, 241, 476, 873, 687, 691, 453, 895, 767, 665, 811, 380, 955, 204, 181, 349, 723, 69, 463, 502, 318, 477];
export const MOST_PEOPLE = 30, MOST_ROOMS = 200, LONGEST = 400, LONGEST_NAME = 20;
/** Answers being written in one room at the same time, turns it remembers, and finished turns the model is reminded of. */
const AT_ONCE = 6, TURNS = 60, REMINDED = 4;
/** How long somebody may be gone before their place is given up, and a room nobody is in. */
const AWAY_MS = 15_000, EMPTY_MS = 30 * 60_000, PING_MS = 20_000;
/** Browsers that lend a seat to one answer at most: each is sent some 4 kB a call. */
const LENT = 12;
/** Seats a room should have before nobody is given a second one: four are called for 87 to 97% of an answer's words. */
const ENOUGH = 4;
/** A browser with this many calls unanswered (some two seconds of writing) gets no more words that somebody else could color:
 *  a phone in a pocket would leave them all white. */
const BEHIND = 32;
/** Names the model is told. With them it answers as one of the group; without, as a model that talks about itself. */
const NAMED = 8;
/** What goes in front of a room's questions. */
export function lead(names: readonly string[]): string {
  const more = names.length - NAMED, all = more > 0 ? [...names.slice(0, NAMED), `${more} more`] : names;
  return `You are a witty friend in a group chat with ${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]}. Answer everybody in two to four short sentences.`;
}
const plain = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim().slice(0, most) : '');

const seatsOf = (p: Person) => (p.both ? [p.seat, p.second!] : [p.seat]);

export class Room {
  readonly people = new Map<string, Person>();
  readonly turns: Turn[] = [];
  private readonly sent = new Map<string, Sent>();
  private next = 1;
  /** When the last of them left. */
  quiet: number;
  constructor(readonly id: string, private readonly o: RoomsOptions, private readonly number: () => number, private readonly count: RoomsCount) { this.quiet = this.now(); }
  private now() { return (this.o.clock ?? Date.now)(); }

  private tell(name: string, v: unknown) { for (const p of this.people.values()) p.out?.event(name, v); }
  private list() { return [...this.people.values()].map(({ id, name, seat, on, second, both, words, calls, same }) => ({ id, name, seat, on, second: on && both ? second : null, words, calls, same })); }

  /** A lively seat nobody here has. */
  private free(): number {
    const taken = new Set([...this.people.values()].flatMap((p) => [p.seat, p.second]));
    const seat = this.o.lively().find((s) => !taken.has(s));
    if (seat !== undefined) return seat;
    for (let s = 0; s < this.o.seats; s++) if (!taken.has(s)) return s;
    return 0;
  }

  /** Lets somebody in, or back in. Null when it is full. Returns what to do when their connection ends. `as`: the number they had
   *  here before the floor was started again, so that everybody keeps their color. */
  enter(me: string, name: string, test: boolean, out: Out, as = 0): (() => void) | null {
    let p = this.people.get(me);
    if (!p) {
      if (this.people.size >= MOST_PEOPLE) return null;
      const id = as > 0 && as < 1000 && ![...this.people.values()].some((q) => q.id === as) ? as : this.next;
      this.next = Math.max(this.next, id + 1);
      p = { id, me, name: name || `Guest ${id}`, seat: this.free(), on: false, second: null, both: false, words: 0, calls: 0, same: 0, test, out, left: 0, open: 0, owed: 0 };
      this.people.set(me, p);
    }
    if (name) p.name = name;
    // Whether the seat is still there after a break only their browser knows. It says so next.
    p.out = out; p.open = p.owed = 0; p.on = p.both = false;
    out.event('room', { you: p.id, people: this.list(), turns: this.turns.map(({ id, by, name, text, said, color, state, note }) => ({ id, by, name, text, said, color, state, note })) });
    this.tell('people', this.list());
    const who = p;
    return () => { if (who.out === out) { who.out = null; who.left = this.now(); } };
  }

  /** Every now and then: those who have been gone for a while are gone. False when the room is over. */
  tick(): boolean {
    const now = this.now();
    let went = false;
    for (const p of [...this.people.values()]) if (!p.out && now - p.left > AWAY_MS) { this.people.delete(p.me); went = true; }
    if (went) this.tell('people', this.list());
    if (this.people.size) this.quiet = now;
    return now - this.quiet <= EMPTY_MS;
  }
  ping() { this.tell('ping', {}); }
  close() { for (const p of this.people.values()) p.out?.end(); }

  /** Their browser holds a seat now, the one it was given or one it held before. */
  lend(me: string, seat: unknown): { seat: number } | null {
    const p = this.people.get(me);
    if (!p) return null;
    if (this.may(p, seat)) p.seat = seat;
    p.on = Number.isInteger(seat) && p.seat === seat;
    this.count.most = Math.max(this.count.most, [...this.people.values()].filter((q) => q.on && q.out && !q.test).length);
    this.tell('people', this.list());
    return { seat: p.seat };
  }

  /** A second seat for somebody who holds one. Without a number: which one to fetch, or null when the room has enough of them.
   *  With one: their browser holds it now. */
  more(me: string, seat: unknown): { seat: number | null } | null {
    const p = this.people.get(me);
    if (!p) return null;
    if (!p.on) return { seat: null };
    if (seat === undefined || seat === null) {
      const used = [...this.people.values()].reduce((n, q) => n + (q.out && q.on ? 1 : 0) + (q.second === null ? 0 : 1), 0);
      if (p.second === null && used < ENOUGH) p.second = this.free();
      return { seat: p.second };
    }
    if (!this.may(p, seat) || seat === p.seat) return { seat: null };
    p.second = seat; p.both = true;
    this.tell('people', this.list());
    return { seat };
  }
  private may(p: Person, seat: unknown): seat is number {
    return Number.isInteger(seat) && (seat as number) >= 0 && (seat as number) < this.o.seats && ![...this.people.values()].some((q) => q !== p && (q.seat === seat || q.second === seat));
  }

  /** Asks the model, with the last few answers of the room in front. Returns why not, or null. */
  say(me: string, words: unknown): { status: number; message: string } | null {
    const p = this.people.get(me), text = plain(words, LONGEST);
    if (!p) return { status: 404, message: 'you are not in this room any more; open the link again' };
    if (!text) return { status: 400, message: 'write something first' };
    const busy = this.turns.filter((t) => t.state === 'line' || t.state === 'writing');
    if (busy.some((t) => t.by === p.id)) return { status: 429, message: 'your last question is still being answered' };
    if (busy.length >= AT_ONCE) return { status: 429, message: `${AT_ONCE} answers are being written in this room; wait for one to end` };
    const no = this.o.refuse?.();
    if (no) return no;
    const before = this.turns.filter((t) => t.state === 'done' && t.said.length).slice(-REMINDED);
    const messages: RoomMsg[] = [{ role: 'system', content: lead([...this.people.values()].map((q) => q.name)) }, ...before.flatMap((t): RoomMsg[] => [{ role: 'user', content: t.text }, { role: 'assistant', content: t.said.join('') }]), { role: 'user', content: text }];
    // Whoever has the fewest words goes first, should there be more of them than one answer is shared by.
    const lent = [...this.people.values()].filter((q) => q.on && q.out).sort((a, b) => a.words - b.words).slice(0, LENT);
    const turn: Turn = { id: this.number(), by: p.id, name: p.name, text, said: [], color: [], state: 'line', note: '' };
    this.turns.push(turn);
    if (this.turns.length > TURNS) this.turns.shift();
    if (!p.test) this.count.asked++;
    this.tell('ask', { id: turn.id, by: turn.by, name: turn.name, text });
    let leave = () => {};
    const end = (state: 'done' | 'stopped', note: string, more: object = {}) => {
      if (turn.state === 'done' || turn.state === 'stopped') return;
      turn.state = state; turn.note = note;
      this.tell('end', { id: turn.id, state, note, ...more });
    };
    leave = this.o.ask({ messages, own: lent.flatMap(seatsOf), test: p.test, out: {
      event: (name, d) => {
        const v = d as Record<string, unknown>;
        if (name === 'token') this.wrote(turn, v as { i: number; text: string; own?: OwnCall[] }, lent);
        else if (name === 'queue') this.tell('line', { id: turn.id, position: v.position });
        else if (name === 'done') end('done', '', { tokens: v.tokens, ms: v.ms, firstMs: v.firstMs, fingerprint: v.fingerprint });
        else if (name === 'error') end('stopped', String(v.message));
        // Nobody is here to read it any more.
        if (!this.people.size) leave();
      },
      end: () => end('stopped', 'this answer stopped before its end; please ask again'),
    } as Out });
    return null;
  }

  private wrote(t: Turn, { text, own = [] }: { i: number; text: string; own?: OwnCall[] }, lent: readonly Person[]) {
    t.state = 'writing';
    const at = t.said.push(text) - 1;
    t.color.push(null);
    this.tell('tok', { id: t.id, at, text });
    // A token can call the seats of several people and has one color: that of whoever has the fewest words so far, those they are
    // still working on included, and keeps up.
    const who = lent.filter((p) => p.out && p.on && own.some(([seat]) => seatsOf(p).includes(seat))), prompt = who.filter((p) => p.open < BEHIND), word = /\S/.test(text);
    const paints = who.length ? (prompt.length ? prompt : who).reduce((a, b) => (b.words + b.owed < a.words + a.owed ? b : a)) : null;
    for (const p of who) {
      const calls = own.filter(([seat]) => seatsOf(p).includes(seat));
      calls.forEach(([, , right], k) => this.sent.set(`${p.id}.${t.id}.${at}.${k}`, { by: p, right, paints: p === paints && !k, word }));
      p.open += calls.length;
      if (p === paints && word) p.owed++;
      p.out!.event('work', { id: t.id, at, calls: calls.map(([seat, x], k) => [k, seat, x]) });
    }
  }

  /** What a browser came to, a few calls at a time: [turn, token, call, fingerprint]. */
  did(me: string, got: unknown): { same: number } | null {
    const p = this.people.get(me);
    if (!p || !Array.isArray(got)) return null;
    const painted: [number, number][] = [];
    let same = 0;
    for (const g of got.slice(0, 200)) {
      if (!Array.isArray(g)) continue;
      const [id, at, k, print] = g as [number, number, number, string], key = `${p.id}.${id}.${at}.${k}`, s = this.sent.get(key);
      if (!s) continue;
      this.settle(key, s);
      p.calls++;
      if (s.right !== print) continue;
      same++; p.same++;
      const t = this.turns.find((x) => x.id === id);
      if (!s.paints || !t || t.color[at] !== null) continue;
      t.color[at] = p.id;
      if (s.word) p.words++;
      painted.push([id, at]);
    }
    if (same) this.tell('did', { by: p.id, words: p.words, calls: p.calls, same: p.same, painted });
    return { same };
  }
  private settle(key: string, { by, paints, word }: Sent) {
    this.sent.delete(key);
    by.open = Math.max(0, by.open - 1);
    if (paints && word) by.owed = Math.max(0, by.owed - 1);
  }
  /** Calls nobody will answer any more. */
  forget() {
    const live = new Set(this.turns.slice(-AT_ONCE * 2).map((t) => t.id));
    for (const [k, s] of this.sent) if (!live.has(Number(k.split('.')[1]))) this.settle(k, s);
  }
}

export class Rooms {
  readonly open = new Map<string, Room>();
  private readonly every: NodeJS.Timeout;
  private turns = 0;
  private pinged = 0;
  readonly count: RoomsCount;
  constructor(private readonly o: RoomsOptions) { this.count = { asked: o.before?.asked ?? 0, most: o.before?.most ?? 0 }; this.every = setInterval(() => this.tick(), 5_000); this.every.unref(); }

  tick(now = (this.o.clock ?? Date.now)()) {
    for (const [id, r] of this.open) { r.forget(); if (!r.tick()) this.open.delete(id); }
    if (now - this.pinged >= PING_MS) { this.pinged = now; for (const r of this.open.values()) r.ping(); }
  }
  /** Rooms with somebody in them, and how many people that is. */
  view() { const full = [...this.open.values()].filter((r) => r.people.size); return { open: full.length, people: full.reduce((n, r) => n + r.people.size, 0), ...this.count }; }
  room(id: string, make = false): Room | null {
    let r = this.open.get(id) ?? null;
    // A number no two turns share, not even with those of a room that had this name before the floor was started again.
    if (!r && make && this.open.size < MOST_ROOMS) this.open.set(id, (r = new Room(id, this.o, () => Date.now() * 100 + (this.turns = (this.turns + 1) % 100), this.count)));
    return r;
  }
  close() { clearInterval(this.every); for (const r of this.open.values()) r.close(); this.open.clear(); }
}

/** Its addresses on the floor: GET /v1/room/<name>?me=<a word only this browser knows>&name= stays open and tells what happens;
 *  POST …/say {me, text}, …/lend {me, seat, second} and …/did {me, got}. True when the request was for one of them. */
export async function roomDoor(req: IncomingMessage, res: ServerResponse, url: URL, rooms: Rooms): Promise<boolean> {
  const m = /^\/v1\/room\/([a-z0-9]{8,24})(?:\/(say|lend|did))?$/.exec(url.pathname);
  if (!m || (m[2] ? req.method !== 'POST' : req.method !== 'GET')) return false;
  const key = (v: unknown) => (typeof v === 'string' && /^[a-z0-9]{12,40}$/i.test(v) ? v : null);
  if (!m[2]) {
    const me = key(url.searchParams.get('me')), room = me && rooms.room(m[1], true);
    if (!me) { json(res, 400, { error: 'me is a word of 12 letters or more that only your browser knows' }); return true; }
    if (!room) { json(res, 503, { error: 'every room is taken right now; try again in a while' }); return true; }
    if (!room.people.has(me) && room.people.size >= MOST_PEOPLE) { json(res, 429, { error: `this room is full: ${MOST_PEOPLE} people are in it` }); return true; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const leave = room.enter(me, plain(url.searchParams.get('name'), LONGEST_NAME), url.searchParams.has('test'), sseOut(res), Number(url.searchParams.get('as')) | 0);
    res.on('close', () => leave?.());
    return true;
  }
  let b: { me?: unknown; text?: unknown; seat?: unknown; second?: unknown; got?: unknown };
  try { b = JSON.parse((await readBody(req, 32 * 1024)).toString('utf8')) ?? {}; } catch { json(res, 400, { error: 'body must be JSON' }); return true; }
  const me = key(b.me) ?? '', room = rooms.room(m[1]);
  if (m[2] === 'say') {
    const no = room ? room.say(me, b.text) : { status: 404, message: 'you are not in this room any more; open the link again' };
    json(res, no?.status ?? 200, no ? { error: no.message } : { ok: true });
    return true;
  }
  const so = m[2] === 'did' ? room?.did(me, b.got) : b.second === true ? room?.more(me, b.seat) : room?.lend(me, b.seat);
  json(res, so ? 200 : 404, so ?? { error: 'you are not in this room any more; open the link again' });
  return true;
}
