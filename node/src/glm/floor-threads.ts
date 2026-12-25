// The floor's matrices and the seats over several threads. A token goes through billions of weights, and every one of those
// products can be cut by rows. All of the weights are in shared memory, once; whichever thread is free takes the next few
// rows, so a slow core holds nobody up. A row's sum is an exact integer, so the answer has the same bits however many threads
// there are and whoever took which rows.
//
// What a conversation has read so far is split by heads instead: every thread keeps the keys and values of its own heads,
// and no head needs another's.
//
// The floor asks for hundreds of small products a token, so threads wait on a counter in shared memory and not for messages.
import { extname } from 'node:path';
import { Worker, isMainThread, parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';
import type { QBatch } from '../real/arena.ts';
import { loadNative, type Native } from '../native.ts';
import { Past, pastOn, placeOf, type PastShape, type Share } from '../real/past.ts';
import { seatWork, type SeatDesk } from './hall.ts';
import { BLOCK, matrixBytes, packPasses, type ExpertShape, type Passes } from './q4.ts';
import { Hands, SharedWeights, TOGETHER, type Place } from './shared.ts';

type Setup = { ctl: SharedArrayBuffer; page: SharedArrayBuffer; widest: number; threads: number; thread: number; native?: string | null };
/** A new block of shared memory. */
type Block = { block: WebAssembly.Memory };
/** A conversation's layer to keep heads for, one to fill from another, or one to let go of. */
type Heads = { past: number; shape: PastShape; a: number; b: number } | { from: number; to: number; words: number } | { gone: number };
type Packing = { w: SharedArrayBuffer; out: SharedArrayBuffer; rows: number; cols: number; passes: Passes; from: number; to: number };
/**
 * The counter threads wait on, how many are still at work, what to do (0 to 2 below, or under that a conversation to look back
 * over), what went wrong. For a look back: the new word's place, how many words, and on a later lap the first lap's memory
 * (-1 for none) and the first word it sees of its own. For a matrix: the next rows nobody has taken, in how many pieces, how many rows
 * in a piece, vectors, rows, columns, copies, and where each copy is.
 */
const GO = 0, LEFT = 1, WHICH = 2, FAILED = 3, AT = 4, WORDS = 5, FIRST = 6, FROM = 7;
const NEXT = 8, PIECES = 9, STEP = 10, VECTORS = 11, ROWS = 12, COLS = 13, COPIES = 14, WHERE = 16, CTL_BYTES = 128;
const MATRIX = 0, SEATS = 1, MAIL = 2, JOB = 3, LOOK = -1;
/** One of native.c's jobs: its kind and its twelve numbers. For one of those the counters below NEXT are how many pieces there are and how many a thread takes at once. */
const NUMBERS = 13;
/** A job of fewer multiplications than this isn't worth waking anybody for. */
const JOB_WORK = 2 ** 16;
/** A piece of a matrix worth going back to the counter for, in weights. */
const PIECE = 2 ** 17;
const pageBytes = (widest: number) => TOGETHER * (8 + widest * 10) + widest * 24 + NUMBERS * 8;
/** Turns a thread watches the counter for before it sleeps: long enough to last from one product to the next. */
const SPIN = 60_000, PATIENCE = 60_000;

/** Where rows a up to b of a packed matrix are: their weights, their scales, their units. */
function pieces(blob: Uint8Array, rows: number, cols: number, a: number, b: number): Uint8Array[] {
  const line = cols / 2, scales = (cols / BLOCK) * 2, sAt = rows * line, uAt = sAt + rows * scales;
  return [blob.subarray(a * line, b * line), blob.subarray(sAt + a * scales, sAt + b * scales), blob.subarray(uAt + a * 4, uAt + b * 4)];
}
/** Packs its rows of a matrix into their places in the whole. */
function packRows({ w, out, rows, cols, passes, from, to }: Packing) {
  const n = to - from, mine = packPasses(new Float32Array(w, from * cols * 4, n * cols), n, cols, passes), all = new Uint8Array(out), one = matrixBytes(rows, cols), part = matrixBytes(n, cols);
  for (let p = 0; p < passes; p++) {
    const got = pieces(mine.subarray(p * part, (p + 1) * part), n, cols, 0, n);
    pieces(all.subarray(p * one, (p + 1) * one), rows, cols, from, to).forEach((to, i) => to.set(got[i]));
  }
}

/** One thread's work on a matrix: rows nobody has taken yet, until there are none. */
function rowsWork(ctl: Int32Array, hands: Hands, { q, scale, out }: Page) {
  const pieces = ctl[PIECES], step = ctl[STEP], t = ctl[VECTORS], rows = ctl[ROWS], cols = ctl[COLS], copies = ctl[COPIES], from = Array.from({ length: t }, (_, k) => k * cols);
  let taken = -1;
  for (let i = Atomics.add(ctl, NEXT, 1); i < pieces; i = Atomics.add(ctl, NEXT, 1)) {
    const a = i * step, b = Math.min(rows, a + step), n = b - a;
    for (let c = 0; c < copies; c++) {
      const block = ctl[WHERE + 2 * c], at = ctl[WHERE + 2 * c + 1];
      if (taken !== block) hands.take(taken = block, q, from, t, cols);
      const sums = hands.sums(block, at, rows, cols, a, b, t), unit = hands.units(block, at, rows, cols, a, b);
      for (let k = 0; k < t; k++) {
        const s = scale[k], o = k * rows + a, g = k * n;
        if (c === 0) for (let r = 0; r < n; r++) out[o + r] = sums[g + r] * unit[r] * s;
        else for (let r = 0; r < n; r++) out[o + r] += sums[g + r] * unit[r] * s;
      }
    }
  }
}

/** One thread's part of a job in C: pieces nobody has taken yet. */
function jobWork(ctl: Int32Array, native: Native, { more: m }: Page) {
  const pieces = ctl[PIECES], step = ctl[STEP];
  for (let a = Atomics.add(ctl, NEXT, step); a < pieces; a = Atomics.add(ctl, NEXT, step))
    native.job(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12], a, Math.min(pieces, a + step));
}

/** One thread's heads of every conversation being read. */
class OwnHeads {
  private readonly held = new Map<number, { past: Past; a: number; b: number } | null>();

  do(m: Heads) {
    if ('gone' in m) this.held.delete(m.gone);
    else if ('past' in m) this.held.set(m.past, m.b > m.a ? { past: new Past({ ...m.shape, heads: m.b - m.a }), a: m.a, b: m.b } : null);
    else this.held.get(m.to)?.past.copy(this.held.get(m.from)!.past, m.words);
  }

  look(id: number, { key, value, asked, scale, out }: Page, at: number, words: number, first: number, from: number) {
    const mine = this.held.get(id), before = first < 0 ? null : this.held.get(first);
    if (mine === undefined || before === undefined) throw new Error('this conversation is over');
    if (!mine) return;
    const { past, a, b } = mine, n = past.c.headDim, wide = past.c.valueDim ?? n;
    out.set(past.look(at, key.subarray(a * n, b * n), value.subarray(a * wide, b * wide), asked.subarray(a * n, b * n), words, scale[0], before ? { first: before.past, from } : undefined), a * wide);
  }
}

/** One layer of a conversation, every thread keeping some of its heads. Close it when the conversation ends: the threads hold the memory. */
export class SplitPast {
  constructor(private readonly on: FloorThreads, private readonly id: number, readonly c: PastShape) {}

  look(position: number, key: Float64Array, value: Float64Array, query: Float64Array, count: number, inv: number, over?: { first: unknown; from: number }): Float64Array {
    if (position >= this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    if (over && (!(over.first instanceof SplitPast) || over.first.on !== this.on)) throw new Error('the first lap is kept by other threads');
    return this.on.look(this.id, this.c, position, key, value, query, count, inv, over ? (over.first as SplitPast).id : -1, over?.from ?? 0);
  }

  copy(from: unknown, count: number) {
    if (!(from instanceof SplitPast) || from.on !== this.on) throw new Error('that conversation is kept by other threads');
    if (count > this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    this.on.heads(() => ({ from: from.id, to: this.id, words: count }));
  }

  close() { this.on.heads(() => ({ gone: this.id })); }
}

export class FloorThreads {
  private readonly hands: Hands;
  private readonly weights: SharedWeights;
  private readonly ownHeads = new OwnHeads();
  private readonly ctl: Int32Array;
  private readonly page: Page;
  private desk: SeatDesk | null = null;
  private pasts = 0;
  private readonly native: Native | null;
  /** Has one of native.c's jobs done between the threads. Only where the kernel is compiled for this chip. */
  readonly job?: Share;

  private constructor(private readonly crew: Worker[], setup: Setup, expect: number) {
    this.hands = new Hands(0, setup.widest, setup.native);
    const native = this.native = setup.native ? loadNative(setup.native) : null;
    if (native) {
      pastOn(native);
      this.job = (kind, w, pieces, work) => {
        const { ctl, page: { more } } = this;
        more.fill(0); more[0] = kind; more.set(w, 1);
        ctl[NEXT] = 0; ctl[PIECES] = pieces; ctl[STEP] = Math.max(1, Math.floor(pieces / (this.size * 8)));
        if (work < JOB_WORK || pieces < 2) jobWork(ctl, native, this.page); else this.together(JOB, () => jobWork(ctl, native, this.page));
      };
    }
    this.weights = new SharedWeights(setup.threads, setup.widest, expect, (mem) => { this.mail(() => ({ block: mem }), () => this.hands.add(mem)); });
    this.ctl = new Int32Array(setup.ctl);
    this.page = pageOf(setup);
  }

  get size() { return this.crew.length + 1; }

  /** Only the thread that asks. */
  static alone(widest: number): FloorThreads {
    return new FloorThreads([], { ctl: new SharedArrayBuffer(CTL_BYTES), page: new SharedArrayBuffer(pageBytes(widest)), widest, threads: 1, thread: 0 }, 0);
  }

  /** `threads` counts the one that asks. `widest` is the longest row or column any matrix has, `expect` the bytes of weights that will be placed, if known, `native` a kernel from src/native.ts. */
  static async open(threads: number, widest: number, expect = 0, native: string | null = null): Promise<FloorThreads> {
    const setup: Setup = { ctl: new SharedArrayBuffer(CTL_BYTES), page: new SharedArrayBuffer(pageBytes(widest)), widest, threads, thread: 0, native };
    const crew = Array.from({ length: threads - 1 }, (_, i) => new Worker(new URL(`./floor-threads${extname(import.meta.url)}`, import.meta.url), { workerData: { ...setup, thread: i + 1 } }));
    await Promise.all(crew.map((w) => new Promise((ok, no) => { w.once('message', ok); w.once('error', no); })));
    crew.forEach((w) => { w.on('error', () => {}); w.unref(); });
    return new FloorThreads(crew, setup, expect);
  }

  /** Something every thread is told on its own, and done with before the next thing starts. */
  private mail(job: (thread: number) => Block | Packing | Heads | { desk: SeatDesk }, mine: () => void) {
    this.crew.forEach((c, i) => c.postMessage(job(i + 1)));
    this.together(MAIL, mine);
  }

  /** Room for weights in the memory all threads read. */
  room(bytes: number): { place: Place; into: Uint8Array } {
    const place = this.weights.room(bytes);
    return { place, into: this.weights.bytes(place, bytes) };
  }

  /** Where a view lies, for a job. */
  at(view: ArrayBufferView): number { return placeOf(this.native!, view); }

  /** Takes a matrix packed once or more (the passes add up), and gives back how to multiply up to `TOGETHER` vectors by it: [vector][row]. For jobs in C it says where each pass lies. */
  place(parts: Uint8Array[], rows: number, cols: number): ((x: QBatch) => Float64Array) & { lies: number[] } {
    const { page: { out, q, scale, wide }, ctl } = this;
    if (rows > wide || cols > wide) throw new Error(`a ${rows}x${cols} matrix is wider than these threads were opened for`);
    const lies: number[] = [], at = parts.map((b) => { const { place, into } = this.room(b.length); into.set(b); if (this.native) lies.push(this.at(into)); return place; });
    return Object.assign((x: QBatch) => {
      if (x.t < 1 || x.t > TOGETHER || x.n !== cols) throw new Error(`this matrix takes 1 to ${TOGETHER} vectors of ${cols} values`);
      q.set(x.q); scale.set(x.scale);
      const pieces = Math.max(1, Math.min(rows >> 1, this.size * 4, Math.ceil((rows * cols * parts.length * x.t) / PIECE)));
      ctl[NEXT] = 0; ctl[STEP] = Math.ceil(rows / pieces / 2) * 2; ctl[PIECES] = Math.ceil(rows / ctl[STEP]); ctl[VECTORS] = x.t; ctl[ROWS] = rows; ctl[COLS] = cols; ctl[COPIES] = parts.length;
      at.forEach((p, i) => { ctl[WHERE + 2 * i] = p.block; ctl[WHERE + 2 * i + 1] = p.at; });
      this.together(MATRIX, () => rowsWork(ctl, this.hands, this.page));
      return out.slice(0, x.t * rows);
    }, { lies });
  }

  /** A desk for questions to seats (src/glm/hall.ts): every thread gets it, and `seats` sets them all to what is on it. */
  sit(desk: SeatDesk) {
    if (desk.shape.inter * 2 > this.page.wide || desk.shape.hidden * 2 > this.page.wide) throw new Error('these seats are wider than these threads were opened for');
    this.mail(() => ({ desk }), () => { this.desk = desk; });
  }
  seats() { this.together(SEATS, () => seatWork(this.desk!, this.hands, () => !!Atomics.load(this.ctl, FAILED))); }

  /** Packs a matrix, every thread its own rows: the bytes are those of packing it whole. */
  pack(w: Float32Array, rows: number, cols: number, passes: Passes): Buffer {
    const n = this.crew.length + 1, cut = (i: number) => Math.floor((rows * i) / n), shared = new SharedArrayBuffer(rows * cols * 4), out = new SharedArrayBuffer(matrixBytes(rows, cols) * passes);
    new Float32Array(shared).set(w);
    const job = (i: number): Packing => ({ w: shared, out, rows, cols, passes, from: cut(i), to: cut(i + 1) });
    this.mail(job, () => packRows(job(0)));
    return Buffer.from(new Uint8Array(out));
  }

  /** Room for one layer of a conversation. With jobs in C every thread reads it where it lies; without, its heads are shared out. `twice` for a layer that is walked more than once. */
  keep(shape: PastShape, twice = false): SplitPast | Past {
    return this.job && !twice ? new Past(shape, this.job) : this.past(shape);
  }
  /** The same, its heads shared out. */
  past(shape: PastShape): SplitPast {
    const n = this.crew.length + 1, id = this.pasts++, cut = (i: number) => Math.floor((shape.heads * i) / n), widest = this.page.wide;
    if (shape.heads * Math.max(shape.headDim, shape.valueDim ?? 0) > widest) throw new Error('these heads are wider than these threads were opened for');
    this.heads((i) => ({ past: id, shape, a: cut(i), b: cut(i + 1) }));
    return new SplitPast(this, id, shape);
  }

  /** The same thing done by every thread to the heads it keeps. */
  heads(job: (thread: number) => Heads) {
    this.mail(job, () => this.ownHeads.do(job(0)));
  }

  look(id: number, c: PastShape, at: number, k: Float64Array, v: Float64Array, q: Float64Array, words: number, inv: number, first = -1, from = 0): Float64Array {
    const { page, ctl } = this;
    page.key.set(k); page.value.set(v); page.asked.set(q); page.scale[0] = inv; ctl[AT] = at; ctl[WORDS] = words; ctl[FIRST] = first; ctl[FROM] = from;
    this.together(LOOK - id, () => this.ownHeads.look(id, page, at, words, first, from));
    return page.out.slice(0, c.heads * (c.valueDim ?? c.headDim));
  }

  private together(which: number, mine: () => void) {
    const { ctl, crew } = this;
    ctl[WHICH] = which; ctl[LEFT] = crew.length;
    Atomics.add(ctl, GO, 1);
    Atomics.notify(ctl, GO);
    mine();
    for (let left = Atomics.load(ctl, LEFT), turns = 0; left > 0; left = Atomics.load(ctl, LEFT)) {
      if (turns++ < SPIN) continue;
      if (Atomics.wait(ctl, LEFT, left, PATIENCE) === 'timed-out') throw new Error('a floor thread stopped answering');
    }
    if (ctl[FAILED]) throw new Error('a floor thread could not do its rows');
  }

  async close() { await Promise.all(this.crew.map((w) => w.terminate())); }
}

type Page = ReturnType<typeof pageOf>;
function pageOf({ page, widest }: Setup) {
  const long = (at: number, n: number) => new Float64Array(page, at * 8, n), T = TOGETHER, sums = T + T * widest;
  return { wide: widest, scale: long(0, T), out: long(T, T * widest), key: long(sums, widest), value: long(sums + widest, widest), asked: long(sums + 2 * widest, widest), more: long(sums + 3 * widest, NUMBERS), q: new Int16Array(page, (sums + 3 * widest + NUMBERS) * 8, T * widest) };
}

function work(setup: Setup): never {
  const native = setup.native ? loadNative(setup.native) : null;
  pastOn(native);
  const ctl = new Int32Array(setup.ctl), page = pageOf(setup), hands = new Hands(setup.thread, setup.widest, setup.native), heads = new OwnHeads(), failed = () => !!Atomics.load(ctl, FAILED);
  let seen = 0, desk: SeatDesk | null = null;
  parentPort!.postMessage('here');
  for (;;) {
    for (let turns = 0; Atomics.load(ctl, GO) === seen; turns++) if (turns > SPIN) Atomics.wait(ctl, GO, seen);
    seen = (seen + 1) | 0;
    try {
      const which = ctl[WHICH];
      if (which === MATRIX) rowsWork(ctl, hands, page);
      else if (which === JOB) jobWork(ctl, native!, page);
      else if (which === SEATS) seatWork(desk!, hands, failed);
      else if (which === MAIL) {
        const m = receiveMessageOnPort(parentPort!)!.message as Block | Packing | Heads | { desk: SeatDesk };
        if ('block' in m) hands.add(m.block); else if ('desk' in m) desk = m.desk; else if ('w' in m) packRows(m); else heads.do(m);
      } else heads.look(LOOK - which, page, ctl[AT], ctl[WORDS], ctl[FIRST], ctl[FROM]);
    } catch { Atomics.store(ctl, FAILED, 1); }
    if (Atomics.sub(ctl, LEFT, 1) === 1) Atomics.notify(ctl, LEFT);
  }
}
if (!isMainThread && (workerData as Setup | null)?.page instanceof SharedArrayBuffer) work(workerData as Setup);
