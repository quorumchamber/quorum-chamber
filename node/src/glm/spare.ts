// Answers for the GLM-5.2 seats nobody holds yet, from the packed files on this machine's own disk.
//
// All 19,200 seats are 386 GB, more than a server's memory and less than its disk. A token calls 600 of them, so the ones
// called lately stay in memory and the rest are read when they are needed, by as many threads as the machine can spare. The
// answers are the very bytes a holder's machine would send, so as holders arrive the sentence stays the same and this
// machine has less to do.
import { extname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { GLM_EXPERT, seatBytes, type ExpertShape } from './q4.ts';
import { decodeOutput, encodeInput, vectorBytes } from './runtime.ts';

export type SpareOptions = {
  /** Where the packed seats are, or go when they are first needed. */
  dir: string;
  /** Every seat's print and the root over them. Without them these threads can only make a model's prints. */
  prints?: Uint8Array;
  root?: Uint8Array;
  /** Bytes of seats to keep in memory, over all threads. */
  room: number;
  threads?: number;
  /** The published model, for seats not on disk yet. */
  base?: string;
  shape?: ExpertShape;
};
/** Seats to answer with, or without a vector, seats to have on disk. */
/** With `into`, a seat's checked bytes go there and nowhere else: src/glm/hall.ts. */
export type SpareJob = { id: number; seats: number[]; x: Uint8Array | null; into?: Uint8Array; /** Some thread has checked it since this start. */ sure?: boolean };
export type SpareDone = { id: number; out: Uint8Array; read: number } | { id: number; error: string };
export type SpareSetup = Omit<SpareOptions, 'room' | 'threads' | 'shape'> & { shape: ExpertShape; most: number };

/** Seats one thread takes at a time. Neighbours are in the same file, so its table of contents is read once for all of them. */
const RUN = 16;

type Thread = { w: Worker; waiting: Map<number, { ok: (d: Uint8Array) => void; no: (e: Error) => void }>; gone?: Error };

export class SpareSeats {
  private readonly threads: Thread[];
  private readonly shape: ExpertShape;
  private next = 0;
  private closed = false;
  /** Seats whose bytes were held against their print since this start, by whichever thread. */
  private readonly checked = new Set<number>();
  /** Answers given, and how many of them had to wait for the disk. */
  readonly served = { calls: 0, read: 0 };

  constructor(o: SpareOptions) {
    const { room, threads: count = 1, shape = GLM_EXPERT, ...rest } = o, most = Math.floor(room / seatBytes(shape) / count);
    if (most < 1) throw new Error(`${count} threads need room for a seat each, ${count * seatBytes(shape)} bytes at least`);
    this.shape = shape;
    this.threads = Array.from({ length: count }, () => {
      const setup: SpareSetup = { ...rest, shape, most }, waiting = new Map<number, { ok: (d: Uint8Array) => void; no: (e: Error) => void }>();
      const w = new Worker(new URL(`./spare-thread${extname(import.meta.url)}`, import.meta.url), { workerData: setup });
      const thread: Thread = { w, waiting }, stop = (e: Error) => { thread.gone ??= e; waiting.forEach((p) => p.no(e)); waiting.clear(); };
      w.on('message', (d: SpareDone) => {
        const p = waiting.get(d.id);
        waiting.delete(d.id);
        if ('error' in d) p?.no(new Error(d.error)); else { this.served.read += d.read; p?.ok(d.out); }
      });
      w.on('error', stop);
      w.on('exit', () => { if (!this.closed) stop(new Error('a thread that reads spare seats stopped')); });
      return thread;
    });
  }

  private async ask({ w, waiting, gone }: Thread, seats: number[], x: Uint8Array | null, into?: Uint8Array, sure = false) {
    if (gone) throw gone;
    const id = this.next++;
    return new Promise<Uint8Array>((ok, no) => { waiting.set(id, { ok, no }); w.postMessage({ id, seats, x, into, sure } satisfies SpareJob); });
  }

  private async each(seats: number[], done: (seat: number, out: Uint8Array) => void, into?: (seat: number) => Uint8Array) {
    const left = [...seats];
    await Promise.all(this.threads.map(async (t) => {
      for (let run = left.splice(0, RUN); run.length; run = left.splice(0, RUN)) for (const seat of run) done(seat, await this.ask(t, [seat], null, into?.(seat)));
    }));
  }

  /** Checks that these seats are on disk and packs the ones that aren't, every thread at once. About 6 s a seat on one core. With `into`, each is put there too. */
  async fill(seats: number[], onSeat?: (done: number) => void, into?: (seat: number) => Uint8Array) {
    let done = 0;
    await this.each(seats, (seat) => { this.checked.add(seat); onSeat?.(++done); }, into);
  }

  /** One seat's checked bytes, put where they are needed by the thread with the least to do: src/glm/hall.ts. */
  bring = async (seat: number, into: Uint8Array): Promise<void> => {
    await this.ask(this.threads.reduce((a, b) => (b.waiting.size < a.waiting.size ? b : a)), [seat], null, into, this.checked.has(seat));
    this.checked.add(seat);
  };

  /** Packs these seats whatever is on disk, keeps them, and gives the print of each: src/glm/prints.ts. */
  make = (seats: number[], onPrint: (seat: number, print: Uint8Array) => void) => this.each(seats, onPrint);

  /** The answers of these seats to one vector, in the order asked. A seat always goes to the same thread, which may still have it. */
  answer = async (seats: number[], x: Float64Array): Promise<Float64Array[]> => {
    if (this.closed) throw new Error('the spare seats are closed');
    const asked = new Uint8Array(encodeInput(x)), one = vectorBytes(this.shape.hidden), out = new Array<Float64Array>(seats.length);
    await Promise.all(this.threads.map(async (thread, t) => {
      const mine = seats.flatMap((s, i) => (s % this.threads.length === t ? [i] : []));
      if (!mine.length) return;
      const got = await this.ask(thread, mine.map((i) => seats[i]), asked);
      mine.forEach((i, k) => { out[i] = decodeOutput(got.slice(k * one, (k + 1) * one), this.shape.hidden); });
    }));
    this.served.calls += seats.length;
    return out;
  };

  async close() {
    this.closed = true;
    await Promise.all(this.threads.map(({ w }) => w.terminate()));
  }
}
