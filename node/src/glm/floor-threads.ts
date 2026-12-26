// The floor's matrices and the seats over several threads. A token goes through billions of weights, and every one of those
// products can be cut by rows. All of the weights are in shared memory, once; whichever thread is free takes the next few
// rows, so a slow core holds nobody up. A row's sum is an exact integer, so the answer has the same bits however many threads
// there are and whoever took which rows.
//
// The floor asks for hundreds of small products a token, so threads wait on a counter in shared memory and not for messages.
import { extname } from 'node:path';
import { Worker, isMainThread, parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';
import type { QBatch } from '../real/arena.ts';
import { addsBytes, loadNative, type Native } from '../native.ts';
import { placeOf, type Share } from '../real/past.ts';
import { seatWork, type SeatDesk } from './hall.ts';
import { keptBytes, packKept, rowsOf, type Kept } from './pack8.ts';
import type { ExpertShape } from './q4.ts';
import { Hands, SharedWeights, TOGETHER, type Place } from './shared.ts';

type Setup = { ctl: SharedArrayBuffer; page: SharedArrayBuffer; widest: number; threads: number; thread: number; native?: string | null };
/** A new block of shared memory. */
type Block = { block: WebAssembly.Memory };
type Packing = { w: SharedArrayBuffer; out: SharedArrayBuffer; rows: number; cols: number; kept: Kept; from: number; to: number };
/**
 * The counter threads wait on, how many are still at work, what to do (one of the four below), what went wrong. For a matrix:
 * the next rows nobody has taken, in how many pieces, how many rows in a piece, vectors, rows, columns, copies (0: one, with a
 * byte a weight), and where each copy is.
 */
const GO = 0, LEFT = 1, WHICH = 2, FAILED = 3;
const NEXT = 8, PIECES = 9, STEP = 10, VECTORS = 11, ROWS = 12, COLS = 13, COPIES = 14, WHERE = 16, CTL_BYTES = 128;
const MATRIX = 0, SEATS = 1, MAIL = 2, JOB = 3;
/** One of native.c's jobs: its kind and its twelve numbers. For one of those the counters below NEXT are how many pieces there are and how many a thread takes at once. */
const NUMBERS = 13;
/** What native.c is told in place of a second packing when the first has a byte a weight. */
const BYTES = 1;
/** A job of fewer multiplications than this isn't worth waking anybody for. */
const JOB_WORK = 2 ** 16;
/** A piece of a matrix worth going back to the counter for, in weights. */
const PIECE = 2 ** 17;
const pageBytes = (widest: number) => TOGETHER * (8 + widest * 10) + NUMBERS * 8;
/** Turns a thread watches the counter for before it sleeps: long enough to last from one product to the next. */
const SPIN = 60_000, PATIENCE = 60_000;

/** Packs its rows of a matrix into their places in the whole. */
function packRows({ w, out, rows, cols, kept, from, to }: Packing) {
  const n = to - from, mine = packKept(new Float32Array(w, from * cols * 4, n * cols), n, cols, kept), all = new Uint8Array(out), bytes = kept === 'bytes', copies = bytes ? 1 : kept, one = all.length / copies, part = mine.length / copies;
  for (let p = 0; p < copies; p++) {
    const got = rowsOf(mine.subarray(p * part, (p + 1) * part), n, cols, 0, n, bytes);
    rowsOf(all.subarray(p * one, (p + 1) * one), rows, cols, from, to, bytes).forEach((to, i) => to.set(got[i]));
  }
}

/** One thread's work on a matrix: rows nobody has taken yet, until there are none. */
function rowsWork(ctl: Int32Array, hands: Hands, { q, scale, out }: Page) {
  const pieces = ctl[PIECES], step = ctl[STEP], t = ctl[VECTORS], rows = ctl[ROWS], cols = ctl[COLS], copies = ctl[COPIES], from = Array.from({ length: t }, (_, k) => k * cols);
  let taken = -1;
  for (let i = Atomics.add(ctl, NEXT, 1); i < pieces; i = Atomics.add(ctl, NEXT, 1)) {
    const a = i * step, b = Math.min(rows, a + step), n = b - a;
    if (!copies) {
      const block = ctl[WHERE];
      if (taken !== block) hands.take(taken = block, q, from, t, cols);
      const { sums, unit } = hands.bytes(block, ctl[WHERE + 1], rows, cols, a, b, q, t);
      for (let k = 0; k < t; k++) for (let r = 0; r < n; r++) out[k * rows + a + r] = sums[k * n + r] * unit[r] * scale[k];
    }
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

export class FloorThreads {
  private readonly hands: Hands;
  private readonly weights: SharedWeights;
  private readonly ctl: Int32Array;
  private readonly page: Page;
  private desk: SeatDesk | null = null;
  private readonly native: Native | null;
  /** Whether matrices with a byte a weight are quick here. */
  readonly bytes: boolean;
  /** Has one of native.c's jobs done between the threads. Only where the kernel is compiled for this chip. */
  readonly job?: Share;

  private constructor(private readonly crew: Worker[], setup: Setup, expect: number) {
    this.hands = new Hands(0, setup.widest, setup.native);
    const native = this.native = setup.native ? loadNative(setup.native) : null;
    this.bytes = !!native && addsBytes(native);
    if (native) {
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
  private mail(job: (thread: number) => Block | Packing | { desk: SeatDesk }, mine: () => void) {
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

  /** Takes a matrix packed once or more (the passes add up), or one with a byte a weight, and gives back how to multiply up to `TOGETHER` vectors by it: [vector][row]. For jobs in C it says where each pass lies, or where the one is and then `BYTES`. */
  place(parts: Uint8Array[], rows: number, cols: number, bytes = false): ((x: QBatch) => Float64Array) & { lies: number[] } {
    const { page: { out, q, scale, wide }, ctl } = this;
    if (rows > wide || cols > wide) throw new Error(`a ${rows}x${cols} matrix is wider than these threads were opened for`);
    const lies: number[] = [], at = parts.map((b) => { const { place, into } = this.room(b.length); into.set(b); if (this.native) lies.push(this.at(into)); return place; });
    if (bytes && this.native) lies.push(BYTES);
    return Object.assign((x: QBatch) => {
      if (x.t < 1 || x.t > TOGETHER || x.n !== cols) throw new Error(`this matrix takes 1 to ${TOGETHER} vectors of ${cols} values`);
      q.set(x.q); scale.set(x.scale);
      const pieces = Math.max(1, Math.min(rows >> 1, this.size * 4, Math.ceil((rows * cols * parts.length * x.t) / PIECE)));
      ctl[NEXT] = 0; ctl[STEP] = Math.ceil(rows / pieces / 2) * 2; ctl[PIECES] = Math.ceil(rows / ctl[STEP]); ctl[VECTORS] = x.t; ctl[ROWS] = rows; ctl[COLS] = cols; ctl[COPIES] = bytes ? 0 : parts.length;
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
  pack(w: Float32Array, rows: number, cols: number, kept: Kept): Buffer {
    const n = this.crew.length + 1, cut = (i: number) => Math.floor((rows * i) / n), shared = new SharedArrayBuffer(rows * cols * 4), out = new SharedArrayBuffer(keptBytes(rows, cols, kept));
    new Float32Array(shared).set(w);
    const job = (i: number): Packing => ({ w: shared, out, rows, cols, kept, from: cut(i), to: cut(i + 1) });
    this.mail(job, () => packRows(job(0)));
    return Buffer.from(new Uint8Array(out));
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
  return { wide: widest, scale: long(0, T), out: long(T, T * widest), more: long(sums, NUMBERS), q: new Int16Array(page, (sums + NUMBERS) * 8, T * widest) };
}

function work(setup: Setup): never {
  const native = setup.native ? loadNative(setup.native) : null;
  const ctl = new Int32Array(setup.ctl), page = pageOf(setup), hands = new Hands(setup.thread, setup.widest, setup.native), failed = () => !!Atomics.load(ctl, FAILED);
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
        const m = receiveMessageOnPort(parentPort!)!.message as Block | Packing | { desk: SeatDesk };
        if ('block' in m) hands.add(m.block); else if ('desk' in m) desk = m.desk; else packRows(m);
      }
    } catch { Atomics.store(ctl, FAILED, 1); }
    if (Atomics.sub(ctl, LEFT, 1) === 1) Atomics.notify(ctl, LEFT);
  }
}
if (!isMainThread && (workerData as Setup | null)?.page instanceof SharedArrayBuffer) work(workerData as Setup);
