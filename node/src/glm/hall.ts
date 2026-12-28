// Every seat of a model in one machine's memory, once, with all of its threads working on whichever seats a token calls.
//
// GLM-4.7-Flash calls four seats a layer. Given a thread each, four cores would work and the rest would wait for them, 46
// times a word. So a seat's work is cut up: a few rows of its gate and up matrices at a time, then a few rows of its down
// matrix, and whichever thread is free takes the next piece of whichever seat. The answers are the very bytes a holder's
// machine sends (src/glm/runtime.ts), which the tests hold it to.
//
// Questions that come at the same moment, from the tokens of a prompt or from several conversations, are answered together,
// and those for the same seat read its weights once.
//
// A machine with too little memory for all of them has fewer chairs than seats. The seats called often and lately stay, and one
// that is called and isn't here is read off the disk straight into the chair of the one worth least (src/glm/keeper.ts). GLM-5.2
// calls again more than half of what it called a moment ago, so 40 GB of chairs spare a machine about half of the reading.
import { quantVec } from '../real/arena.ts';
import { silu } from '../model/exp.ts';
import type { FloorThreads } from './floor-threads.ts';
import { Keeper } from './keeper.ts';
import { matrixBytes, seatBytes, type ExpertShape } from './q4.ts';
import { TOGETHER, type Hands, type Place } from './shared.ts';
import { Stretch } from './stretch.ts';

const I16 = 32767;
/** Vectors and answers one round may have. More wait for the next. */
const VECTORS = 128, ANSWERS = 1024;
/** Seats one stretch of C has at once. */
const SEATS = 128;
/** A piece worth going back to the counter for, in weights. */
const PIECE = 2 ** 17;
/** The next piece of the first half and of the second, seats asked, pieces and rows a piece in each half, seats whose first half is done. */
const NEXT_UP = 0, NEXT_DOWN = 1, ASKED = 2, UPS = 3, UP_ROWS = 4, DOWNS = 5, DOWN_ROWS = 6, READY = 7, HEAD = 8;

/** Where questions and answers are laid out for the threads. */
export type SeatDesk = { shape: ExpertShape; ctl: SharedArrayBuffer; page: SharedArrayBuffer };

const kept = new WeakMap<SeatDesk, ReturnType<typeof lay>>();
const open = (d: SeatDesk) => { let v = kept.get(d); if (!v) kept.set(d, (v = lay(d))); return v; };
/** For each seat asked: its block, where it is there, how many vectors, its first answer, pieces left of both halves; its place in the order of being ready; then which vector each of its answers is to. */
const ctlInts = () => HEAD + ANSWERS * (7 + TOGETHER);
const pageBytes = ({ hidden, inter }: ExpertShape) => 8 * (VECTORS + ANSWERS + ANSWERS * hidden + ANSWERS * inter) + 2 * (VECTORS * hidden + ANSWERS * inter);
function lay({ shape: { hidden, inter }, ctl, page }: SeatDesk) {
  const list = (i: number) => new Int32Array(ctl, 4 * (HEAD + i * ANSWERS), ANSWERS);
  let at = 0;
  const f64 = (n: number) => { const v = new Float64Array(page, at, n); at += n * 8; return v; }, i16 = (n: number) => { const v = new Int16Array(page, at, n); at += n * 2; return v; };
  return {
    ctl: new Int32Array(ctl), block: list(0), at: list(1), t: list(2), first: list(3), up: list(4), down: list(5), ready: list(6), of: new Int32Array(ctl, 4 * (HEAD + 7 * ANSWERS), ANSWERS * TOGETHER),
    scale: f64(VECTORS), midScale: f64(ANSWERS), out: f64(ANSWERS * hidden), mid: f64(ANSWERS * inter), q: i16(VECTORS * hidden), midQ: i16(ANSWERS * inter),
  };
}

/** One thread's part in answering what is on the desk. */
export function seatWork(desk: SeatDesk, hands: Hands, failed: () => boolean) {
  const { hidden, inter } = desk.shape, one = matrixBytes(inter, hidden), d = open(desk), { ctl } = d, asked = ctl[ASKED], from = new Int32Array(TOGETHER);
  // First halves: silu(gate x) times (up x).
  const ups = ctl[UPS], upRows = ctl[UP_ROWS];
  for (let i = Atomics.add(ctl, NEXT_UP, 1), taken = -1; i < asked * ups; i = Atomics.add(ctl, NEXT_UP, 1)) {
    const j = Math.floor(i / ups), a = (i % ups) * upRows, b = Math.min(inter, a + upRows), n = b - a, block = d.block[j], at = d.at[j], t = d.t[j], first = d.first[j];
    if (taken !== j) { for (let k = 0; k < t; k++) from[k] = d.of[j * TOGETHER + k] * hidden; hands.take(block, d.q, from, t, hidden); taken = j; }
    const g = hands.sums(block, at, inter, hidden, a, b, t, 0), u = hands.sums(block, at + one, inter, hidden, a, b, t, 1);
    const gu = hands.units(block, at, inter, hidden, a, b), uu = hands.units(block, at + one, inter, hidden, a, b);
    for (let k = 0; k < t; k++) {
      const s = d.scale[d.of[j * TOGETHER + k]], to = (first + k) * inter + a;
      for (let r = 0, o = k * n; r < n; r++, o++) d.mid[to + r] = silu(g[o] * gu[r] * s) * (u[o] * uu[r] * s);
    }
    if (Atomics.sub(d.up, j, 1) !== 1) continue;
    for (let k = first; k < first + t; k++) d.midScale[k] = quantVec(d.mid.subarray(k * inter, (k + 1) * inter), d.midQ, k * inter);
    Atomics.store(d.ready, Atomics.add(ctl, READY, 1), j);
  }
  // Second halves, in the order the first ones were done.
  const downs = ctl[DOWNS], downRows = ctl[DOWN_ROWS];
  for (let i = Atomics.add(ctl, NEXT_DOWN, 1), taken = -1; i < asked * downs; i = Atomics.add(ctl, NEXT_DOWN, 1)) {
    const turn = Math.floor(i / downs);
    let j = Atomics.load(d.ready, turn);
    for (; j < 0; j = Atomics.load(d.ready, turn)) if (failed()) throw new Error('another thread could not do its part');
    const a = (i % downs) * downRows, b = Math.min(hidden, a + downRows), n = b - a, block = d.block[j], at = d.at[j] + 2 * one, t = d.t[j], first = d.first[j];
    if (taken !== j) { for (let k = 0; k < t; k++) from[k] = (first + k) * inter; hands.take(block, d.midQ, from, t, inter); taken = j; }
    const y = hands.sums(block, at, hidden, inter, a, b, t), unit = hands.units(block, at, hidden, inter, a, b);
    for (let k = 0; k < t; k++) {
      const s = d.midScale[first + k], to = (first + k) * hidden + a;
      for (let r = 0, o = k * n; r < n; r++, o++) d.out[to + r] = Math.fround(y[o] * unit[r] * s);
    }
    if (Atomics.sub(d.down, j, 1) !== 1) continue;
    for (let k = first; k < first + t; k++) asSent(d.out, k * hidden, hidden);
  }
}

/** What is left of an answer once it has travelled as 16-bit integers: `encodeOutput`, then `decodeOutput`. */
function asSent(y: Float64Array, at: number, n: number) {
  let m = 0;
  for (let i = at; i < at + n; i++) { const v = Math.abs(y[i]); if (v > m) m = v; }
  const scale = Math.fround(m / I16);
  for (let i = at; i < at + n; i++) { const v = scale > 0 ? Math.round(y[i] / scale) : 0; y[i] = (v > I16 ? I16 : v < -I16 ? -I16 : v | 0) * scale; }
}

type Ask = { seats: number[]; x: Float64Array; ok: (outs: Float64Array[]) => void; no: (e: Error) => void };
/** For a machine that can't have every seat in memory: how many it can, how many layers of how many seats there are, and what puts a seat's checked bytes where they go. */
export type Chairs = { count: number; layers: number; per: number; bring: (seat: number, into: Uint8Array) => Promise<unknown> };
/** A place in memory with a seat in it: how many questions need it to stay, and when its bytes are there. */
type Chair = { place: Place; into: Uint8Array; needed: number; here: Promise<unknown> | null };

export class SeatHall {
  readonly served = { calls: 0, read: 0 };
  private readonly at = new Map<number, Place>();
  /** Where each seat's bytes lie, for the C kernel. */
  private readonly lies = new Map<number, number>();
  private readonly desk: SeatDesk;
  private waiting: Ask[] = [];
  private soon: NodeJS.Immediate | null = null;
  private closed = false;
  /** Who sits where, places nobody sits in, and questions waiting for enough of them. */
  private readonly sitting = new Map<number, Chair>();
  private readonly empty: Omit<Chair, 'needed' | 'here'>[] = [];
  private readonly standing: { seats: number[]; ok: (c: Chair[]) => void; no: (e: Error) => void }[] = [];
  private built = 0;
  private readonly keeper?: Keeper;

  constructor(private readonly on: FloorThreads, readonly shape: ExpertShape, private readonly chairs?: Chairs) {
    this.desk = { shape, ctl: new SharedArrayBuffer(4 * ctlInts()), page: new SharedArrayBuffer(pageBytes(shape)) };
    on.sit(this.desk);
    if (chairs) this.keeper = new Keeper(chairs.layers, chairs.per);
  }

  /** Where a seat's packed bytes go. Whoever fills it has checked them. */
  room(seat: number): Uint8Array {
    const { place, into } = this.on.room(seatBytes(this.shape));
    this.at.set(seat, place);
    if (this.on.job) this.lies.set(seat, this.on.at(into));
    return into;
  }

  /** The answers of these seats to one vector, in the order asked. */
  answer = (seats: number[], x: Float64Array): Promise<Float64Array[]> => {
    if (this.closed) return Promise.reject(new Error('the seats are closed'));
    if (x.length !== this.shape.hidden) return Promise.reject(new Error(`a seat takes ${this.shape.hidden} values, got ${x.length}`));
    if (this.chairs) return this.seated(seats, x);
    const absent = seats.find((s) => !this.at.has(s));
    if (absent !== undefined) return Promise.reject(new Error(`seat ${absent} is not in memory`));
    return this.asked(seats, x);
  };

  private asked(seats: number[], x: Float64Array): Promise<Float64Array[]> {
    // Not at once: others may ask in the same moment, and the machine has other things to look at between two layers.
    return new Promise((ok, no) => { this.waiting.push({ seats, x, ok, no }); this.soon ??= setImmediate(this.round); });
  }

  /** The same after every seat asked has a chair. They all keep it until the answer is there. */
  private async seated(seats: number[], x: Float64Array): Promise<Float64Array[]> {
    const own = [...new Set(seats)];
    if (own.length > this.chairs!.count) throw new Error(`${own.length} seats asked at once and memory for ${this.chairs!.count}`);
    this.keeper!.called(own);
    // All of its chairs at once or none: a question with half of them could wait for one with the other half forever.
    const mine = (!this.standing.length && this.sit(own)) || await new Promise<Chair[]>((ok, no) => { this.standing.push({ seats: own, ok, no }); });
    try {
      await Promise.all(mine.map((c) => c.here));
      if (this.closed) throw new Error('the seats are closed');
      return await this.asked(seats, x);
    } finally { mine.forEach((c) => { c.needed--; }); this.next(); }
  }
  private next() {
    for (let c: Chair[] | null; this.standing.length && (c = this.sit(this.standing[0].seats)); ) this.standing.shift()!.ok(c);
  }

  /** Gives each of these seats a chair and has the missing ones read, or does nothing when too many chairs are needed by others. */
  private sit(own: number[]): Chair[] | null {
    const { count, per, bring } = this.chairs!, short = own.filter((s) => !this.sitting.has(s)).length - this.empty.length - (count - this.built);
    if (short > 0) {
      const mine = new Set(own), may: number[] = [];
      for (const [seat, c] of this.sitting) if (!c.needed && !c.here && !mine.has(seat)) may.push(seat);
      if (may.length < short) return null;
      for (const s of this.keeper!.least(may, short, Math.floor(own[0] / per))) { this.empty.push(this.sitting.get(s)!); this.forget(s); }
    }
    return own.map((s) => { const c = this.sitting.get(s) ?? this.fetch(s, bring); c.needed++; return c; });
  }
  private fetch(seat: number, bring: Chairs['bring']): Chair {
    const { place, into } = this.empty.pop() ?? (this.built++, this.on.room(seatBytes(this.shape))), c: Chair = { place, into, needed: 0, here: null };
    this.sitting.set(seat, c);
    this.at.set(seat, place);
    if (this.on.job) this.lies.set(seat, this.on.at(into));
    this.served.read++;
    // One that can't be read leaves its chair, and is tried again the next time somebody asks it.
    c.here = bring(seat, into).then(() => { c.here = null; }, (e: Error) => { this.forget(seat); this.empty.push({ place, into }); throw e; });
    c.here.finally(() => this.next()).catch(() => {});
    return c;
  }
  private forget(seat: number) { this.sitting.delete(seat); this.at.delete(seat); this.lies.delete(seat); }

  private round = () => {
    this.soon = null;
    let answers = 0, n = 0;
    while (n < this.waiting.length && n < VECTORS && (n === 0 || answers + this.waiting[n].seats.length <= ANSWERS)) answers += this.waiting[n++].seats.length;
    const asks = this.waiting.splice(0, n);
    if (this.waiting.length) this.soon = setImmediate(this.round);
    let outs: Float64Array[][];
    try { outs = this.ask(asks); } catch (e) { asks.forEach((a) => a.no(e as Error)); return; }
    // Numbers too large to send: a holder's machine would have no answer either.
    asks.forEach((a, i) => (outs[i].every((o) => Number.isFinite(o[0])) ? a.ok(outs[i]) : a.no(new Error('that is not an answer from a seat'))));
  };

  private ask(asks: Ask[]): Float64Array[][] {
    const { hidden, inter } = this.shape, d = open(this.desk), { ctl } = d, groups = new Map<number, { j: number; t: number }>(), where: number[][] = [];
    if (asks.some((a) => a.seats.length > ANSWERS)) throw new Error(`${ANSWERS} seats at a time`);
    if (this.on.job) return this.inC(asks);
    asks.forEach(({ x }, v) => { d.scale[v] = Math.fround(quantVec(x, d.q, v * hidden)); });
    let jobs = 0;
    asks.forEach(({ seats }, v) => where.push(seats.map((seat) => {
      let g = groups.get(seat);
      if (!g || g.t === TOGETHER) { groups.set(seat, (g = { j: jobs++, t: 0 })); const p = this.at.get(seat)!; d.block[g.j] = p.block; d.at[g.j] = p.at; }
      d.of[g.j * TOGETHER + g.t] = v;
      d.t[g.j] = g.t + 1;
      return g.j * TOGETHER + g.t++;
    })));
    let first = 0;
    for (let j = 0; j < jobs; j++) { d.first[j] = first; first += d.t[j]; }
    // Enough pieces for every thread to have one or two, and no smaller than is worth the trouble.
    const cut = (rows: number, weights: number) => { const pieces = Math.max(1, Math.min(rows >> 1, Math.ceil((this.on.size * 3) / jobs), Math.ceil(weights / PIECE))), step = Math.ceil(rows / pieces / 2) * 2; return [Math.ceil(rows / step), step]; };
    [ctl[UPS], ctl[UP_ROWS]] = cut(inter, 2 * inter * hidden);
    [ctl[DOWNS], ctl[DOWN_ROWS]] = cut(hidden, inter * hidden);
    ctl[NEXT_UP] = 0; ctl[NEXT_DOWN] = 0; ctl[ASKED] = jobs; ctl[READY] = 0;
    d.up.fill(ctl[UPS], 0, jobs); d.down.fill(ctl[DOWNS], 0, jobs); d.ready.fill(-1, 0, jobs);
    if (jobs) this.on.seats();
    this.served.calls += first;
    return where.map((own) => own.map((w) => { const k = d.first[Math.floor(w / TOGETHER)] + (w % TOGETHER); return d.out.slice(k * hidden, (k + 1) * hidden); }));
  }

  /** The same in long jobs of the C kernel, a hundred seats or so at a time. */
  private inC(asks: Ask[]): Float64Array[][] {
    const { hidden } = this.shape, xs = asks.map((a) => a.x), asked: { at: number; of: number[]; to: { ask: number; k: number }[] }[] = [], open = new Map<number, (typeof asked)[number]>(), outs = asks.map((a): Float64Array[] => new Array(a.seats.length));
    asks.forEach(({ seats }, ask) => seats.forEach((seat, k) => {
      let a = open.get(seat);
      if (!a || a.of.length === TOGETHER) { open.set(seat, (a = { at: this.lies.get(seat)!, of: [], to: [] })); asked.push(a); }
      a.of.push(ask); a.to.push({ ask, k });
    }));
    for (let i = 0; i < asked.length; i += SEATS) {
      const some = asked.slice(i, i + SEATS), y = Stretch.on(this.on).seats(this.shape, some, xs);
      let first = 0;
      for (const { to } of some) for (const { ask, k } of to) outs[ask][k] = y.slice(first * hidden, ++first * hidden);
    }
    this.served.calls += asks.reduce((n, a) => n + a.seats.length, 0);
    return outs;
  }

  async close() {
    this.closed = true;
    if (this.soon) clearImmediate(this.soon);
    for (const a of [...this.waiting.splice(0), ...this.standing.splice(0)]) a.no(new Error('the seats are closed'));
  }
}
