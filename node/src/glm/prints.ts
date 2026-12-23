// The prints of a model nobody has packed yet. Every other machine is told what a seat must be and checks its own packing
// against that; the first one has nobody to ask, so it packs all the seats, takes each one's print, and keeps both. The
// prints are what the model's root on chain is made of, and from then on anyone who packs the same published files can
// check them.
//
// A print is written after its seat, so a machine that stops halfway goes on from there.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { GLM_EXPERT, seatBytes } from './q4.ts';
import { PRINT } from './shelf.ts';
import { SpareSeats, type SpareOptions } from './spare.ts';

export type PrintOptions = Pick<SpareOptions, 'base' | 'shape'> & {
  /** Where the prints are kept, next to `seats`, the folder the packed seats go to. */
  dir: string;
  /** How many seats the model has. */
  seats: number;
  threads: number;
  onSeat?: (done: number) => void;
};

const read = (file: string): Buffer | null => {
  try { return readFileSync(file); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
};

export async function makePrints({ dir, seats, threads, base, shape = GLM_EXPERT, onSeat }: PrintOptions): Promise<Buffer> {
  const file = join(dir, 'prints'), part = `${file}.part`, whole = read(file), size = seats * PRINT;
  if (whole) {
    if (whole.length !== size) throw new Error(`${file} holds ${whole.length} bytes, not the prints of ${seats} seats`);
    return whole;
  }
  const had = read(part), all = had?.length === size ? had : Buffer.alloc(size);
  const print = (seat: number) => all.subarray(seat * PRINT, (seat + 1) * PRINT), left = Array.from({ length: seats }, (_, i) => i).filter((i) => print(i).every((b) => b === 0));
  mkdirSync(dir, { recursive: true });
  if (all !== had) writeFileSync(part, all);
  const out = openSync(part, 'r+'), packers = new SpareSeats({ dir: join(dir, 'seats'), room: threads * seatBytes(shape), threads, base, shape });
  try {
    let done = seats - left.length;
    await packers.make(left, (seat, made) => { writeSync(out, made, 0, PRINT, seat * PRINT); print(seat).set(made); onSeat?.(++done); });
  } finally { closeSync(out); await packers.close(); }
  renameSync(part, file);
  return all;
}
