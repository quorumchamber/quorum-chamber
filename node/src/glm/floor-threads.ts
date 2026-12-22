// The floor's matrices over several threads. A token goes through about 17.3B floor weights, two seconds on one core, and
// every one of those products can be cut by rows: each thread keeps the same share of the rows of every matrix in memory of
// its own, and they meet in one shared page. A row's sum is an exact integer, so the answer has the same bits however many
// threads there are.
//
// The floor asks for hundreds of small products a token, so threads wait on a counter in shared memory and not for messages.
import { extname } from 'node:path';
import { Worker, isMainThread, parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';
import type { QBatch } from '../real/arena.ts';
import { BLOCK, BLOCK_BYTES, SeatMemory, matmulQ4, matrixBytes, packPasses, placeMatrix, type Passes, type Q4Matrix } from './q4.ts';

type Setup = { ctl: SharedArrayBuffer; page: SharedArrayBuffer; widest: number };
type Share = { parts: Uint8Array[]; rows: number; cols: number; at: number };
type Packing = { w: SharedArrayBuffer; out: SharedArrayBuffer; rows: number; cols: number; passes: Passes; from: number; to: number };
/** The counter threads wait on, how many are still at work, which matrix (-1: something else to do is in the mail), and what went wrong. */
const GO = 0, LEFT = 1, WHICH = 2, FAILED = 3;
const SPIN = 2_000, PATIENCE = 60_000;

/** Where rows a up to b of a packed matrix are: their weights, their scales, their units. */
function pieces(blob: Uint8Array, rows: number, cols: number, a: number, b: number): Uint8Array[] {
  const line = cols / 2, scales = (cols / BLOCK) * 2, sAt = rows * line, uAt = sAt + rows * scales;
  return [blob.subarray(a * line, b * line), blob.subarray(sAt + a * scales, sAt + b * scales), blob.subarray(uAt + a * 4, uAt + b * 4)];
}
/** Those rows as a packed matrix of their own. */
export const cutRows = (blob: Uint8Array, rows: number, cols: number, a: number, b: number) => Uint8Array.from(Buffer.concat(pieces(blob, rows, cols, a, b)));

/** Packs its rows of a matrix into their places in the whole. */
function packRows({ w, out, rows, cols, passes, from, to }: Packing) {
  const n = to - from, mine = packPasses(new Float32Array(w, from * cols * 4, n * cols), n, cols, passes), all = new Uint8Array(out), one = matrixBytes(rows, cols), part = matrixBytes(n, cols);
  for (let p = 0; p < passes; p++) {
    const got = pieces(mine.subarray(p * part, (p + 1) * part), n, cols, 0, n);
    pieces(all.subarray(p * one, (p + 1) * one), rows, cols, from, to).forEach((to, i) => to.set(got[i]));
  }
}

/** One thread's rows of every matrix. */
class Rows {
  private mem: SeatMemory | null = null;
  private readonly held: { at: number; parts: { mem: SeatMemory; m: Q4Matrix }[] }[] = [];
  constructor(private readonly widest: number) {}

  add({ parts, rows, cols, at }: Share) {
    this.held.push({ at, parts: rows === 0 ? [] : parts.map((blob) => {
      if (!this.mem || this.mem.bytes + blob.length + 32 > BLOCK_BYTES) this.mem = new SeatMemory(1, { hidden: this.widest, inter: this.widest });
      return { mem: this.mem, m: placeMatrix(this.mem, blob, rows, cols) };
    }) });
  }

  /** Its rows of matrix `i` times x, written where they belong in `out`. */
  times(i: number, x: QBatch, out: Float64Array) {
    const { at, parts } = this.held[i];
    parts.forEach(({ mem, m }, p) => matmulQ4(mem, m, x).forEach((v, r) => { out[at + r] = p === 0 ? v : out[at + r] + v; }));
  }
}

export class FloorThreads {
  private readonly own: Rows;
  private readonly ctl: Int32Array;
  private readonly page: { scale: Float64Array; out: Float64Array; q: Int16Array };
  private count = 0;

  private constructor(private readonly crew: Worker[], setup: Setup) {
    this.own = new Rows(setup.widest);
    this.ctl = new Int32Array(setup.ctl);
    this.page = pageOf(setup);
  }

  get size() { return this.crew.length + 1; }

  /** Only the thread that asks. */
  static alone(widest: number): FloorThreads {
    return new FloorThreads([], { ctl: new SharedArrayBuffer(16), page: new SharedArrayBuffer(8 + widest * 10), widest });
  }

  /** `threads` counts the one that asks. `widest` is the longest row or column any matrix has. */
  static async open(threads: number, widest: number): Promise<FloorThreads> {
    const setup: Setup = { ctl: new SharedArrayBuffer(16), page: new SharedArrayBuffer(8 + widest * 10), widest };
    const crew = Array.from({ length: threads - 1 }, () => new Worker(new URL(`./floor-threads${extname(import.meta.url)}`, import.meta.url), { workerData: setup }));
    await Promise.all(crew.map((w) => new Promise((ok, no) => { w.once('message', ok); w.once('error', no); })));
    crew.forEach((w) => { w.on('error', () => {}); w.unref(); });
    return new FloorThreads(crew, setup);
  }

  /** Takes a matrix packed once or more (the passes add up), and gives back how to multiply by it. */
  place(parts: Uint8Array[], rows: number, cols: number): (x: QBatch) => Float64Array {
    const { page: { out, q, scale }, crew } = this, n = crew.length + 1, cut = (i: number) => Math.floor((rows * i) / n), id = this.count++;
    const share = (i: number): Share => ({ parts: parts.map((b) => cutRows(b, rows, cols, cut(i), cut(i + 1))), rows: cut(i + 1) - cut(i), cols, at: cut(i) });
    if (rows > out.length || cols > q.length) throw new Error(`a ${rows}x${cols} matrix is wider than these threads were opened for`);
    crew.forEach((w, i) => { const s = share(i + 1); w.postMessage(s, s.parts.map((p) => p.buffer as ArrayBuffer)); });
    this.together(-1, () => this.own.add(share(0)));
    return (x) => {
      if (x.t !== 1 || x.n !== cols) throw new Error(`this matrix takes one vector of ${cols} values`);
      q.set(x.q); scale[0] = x.scale[0];
      this.together(id, () => this.own.times(id, x, out));
      return out.slice(0, rows);
    };
  }

  /** Packs a matrix, every thread its own rows: the bytes are those of packing it whole. */
  pack(w: Float32Array, rows: number, cols: number, passes: Passes): Buffer {
    const n = this.crew.length + 1, cut = (i: number) => Math.floor((rows * i) / n), shared = new SharedArrayBuffer(rows * cols * 4), out = new SharedArrayBuffer(matrixBytes(rows, cols) * passes);
    new Float32Array(shared).set(w);
    const job = (i: number): Packing => ({ w: shared, out, rows, cols, passes, from: cut(i), to: cut(i + 1) });
    this.crew.forEach((c, i) => c.postMessage(job(i + 1)));
    this.together(-1, () => packRows(job(0)));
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

function pageOf({ page, widest }: Setup) {
  return { scale: new Float64Array(page, 0, 1), out: new Float64Array(page, 8, widest), q: new Int16Array(page, 8 + widest * 8, widest) };
}

function work(setup: Setup): never {
  const ctl = new Int32Array(setup.ctl), { scale, out, q } = pageOf(setup), rows = new Rows(setup.widest), widths: number[] = [];
  let seen = 0;
  parentPort!.postMessage('here');
  for (;;) {
    for (let turns = 0; Atomics.load(ctl, GO) === seen; turns++) if (turns > SPIN) Atomics.wait(ctl, GO, seen);
    seen = (seen + 1) | 0;
    try {
      if (ctl[WHICH] < 0) { const m = receiveMessageOnPort(parentPort!)!.message as Share | Packing; if ('w' in m) packRows(m); else { widths.push(m.cols); rows.add(m); } }
      else { const cols = widths[ctl[WHICH]]; rows.times(ctl[WHICH], { q: q.subarray(0, cols), scale, t: 1, n: cols } as QBatch, out); }
    } catch { ctl[FAILED] = 1; }
    if (Atomics.sub(ctl, LEFT, 1) === 1) Atomics.notify(ctl, LEFT);
  }
}
if (!isMainThread && (workerData as Setup | null)?.page instanceof SharedArrayBuffer) work(workerData as Setup);
