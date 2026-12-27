// One thread of src/glm/spare.ts: keeps the seats it was asked for lately, and reads the others off the disk.
import { parentPort, workerData } from 'node:worker_threads';
import { Checkpoint } from './checkpoint.ts';
import { GlmRuntime } from './runtime.ts';
import { SeatShelf, glmSeats, keepSeat } from './shelf.ts';
import type { SpareDone, SpareJob, SpareSetup } from './spare.ts';

const { dir, prints, root, base, shape, most } = workerData as SpareSetup;
const make = glmSeats(new Checkpoint(base), shape), shelf = prints && root ? new SeatShelf({ dir, prints, root, make }) : null, rt = new GlmRuntime('GLM-5.2', shape);
/** Seats in memory, the one used longest ago first. */
const lately = new Set<number>();

/** Packs seats whose prints nobody has yet, and answers with the prints. */
async function first(seats: number[]): Promise<Uint8Array> {
  const made: Uint8Array[] = [];
  for (const seat of seats) {
    const bytes = make.pack(await make.read(seat));
    keepSeat(dir, seat, bytes, make.ending);
    made.push(make.print(seat, bytes));
  }
  return new Uint8Array(Buffer.concat(made));
}

async function answer({ id, seats, x, into, sure }: SpareJob): Promise<SpareDone> {
  if (!shelf) {
    if (x) throw new Error('these seats have no prints yet, so none of them can answer');
    return { id, out: await first(seats), read: 0 };
  }
  const parts: Uint8Array[] = [];
  let read = 0;
  if (!x) { for (const seat of seats) if (into) await shelf.into(seat, into, sure); else await shelf.seat(seat); return { id, out: new Uint8Array(0), read }; }
  for (const seat of seats) {
    if (!lately.delete(seat)) {
      const { bytes } = await shelf.seat(seat);
      if (lately.size === most) { const [oldest] = lately; lately.delete(oldest); rt.leave(oldest); }
      rt.sit(seat, bytes);
      read++;
    }
    lately.add(seat);
    const out = rt.answer([seat], x);
    if (!out) throw new Error('that is not a vector for a seat');
    parts.push(out);
  }
  return { id, out: new Uint8Array(Buffer.concat(parts)), read };
}

let turn: Promise<unknown> = Promise.resolve();
parentPort!.on('message', (j: SpareJob) => {
  turn = turn.then(() => answer(j)).catch((e: Error): SpareDone => ({ id: j.id, error: e.message })).then((d) => parentPort!.postMessage(d));
});
