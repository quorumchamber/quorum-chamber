// Brings the seats of the live demo's model into this browser: read from the model authors' files, packed here, checked
// against the root on chain, and kept so the next visit reads nothing.
import type { Checkpoint } from './checkpoint.ts';
import { MoeSeats, packSeat, partNames, print, readBytes, rootOf, tensorOf, type Shape } from './moe.ts';

/** Where packed seats wait between visits. Losing them costs a download, nothing else. */
export type Shelf = { get(seat: number): Promise<Uint8Array | null>; put(seat: number, bytes: Uint8Array<ArrayBuffer>): Promise<void> };
export type Step = { seat: number; at: 'reading' | 'kept' | 'ready'; done: number; of: number };
export type LoadOptions = {
  seats: number[];
  /** Every seat's fingerprint, 32 bytes each, and the root the model's account on chain has. */
  prints: Uint8Array;
  root: Uint8Array;
  from: Pick<Checkpoint, 'find' | 'get' | 'heard'>;
  shelf: Shelf;
  heard?: (s: Step) => void;
  signal?: AbortSignal;
};

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export async function loadMoe(shape: Shape, o: LoadOptions): Promise<MoeSeats> {
  const total = shape.layers * shape.experts, sitting = new MoeSeats(shape), of = readBytes(shape);
  if (o.prints.length !== total * 32 || !same(await rootOf(o.prints), o.root)) throw new Error('The list of fingerprints is not the one on chain.');
  for (const seat of o.seats) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= total) throw new Error(`There is no seat ${seat}.`);
    o.signal?.throwIfAborted();
    const right = o.prints.subarray(seat * 32, seat * 32 + 32), kept = await o.shelf.get(seat).catch(() => null);
    if (kept && same(await print(kept), right)) {
      sitting.sit(seat, kept);
      o.heard?.({ seat, at: 'kept', done: of, of });
      continue;
    }
    let done = 0;
    o.from.heard = (n) => { done += n; o.heard?.({ seat, at: 'reading', done: Math.min(done, of), of }); };
    const raw = await Promise.all(partNames.map(async (part) => {
      const e = await o.from.find(tensorOf(shape, seat, part)), [rows, cols] = part === 'down_proj' ? [shape.hidden, shape.inter] : [shape.inter, shape.hidden];
      if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error(`Seat ${seat} is not laid out the way this model is.`);
      return o.from.get(e.file, e.from, e.to);
    }));
    o.signal?.throwIfAborted();
    const bytes = packSeat(raw, shape);
    if (!same(await print(bytes), right)) throw new Error(`Seat ${seat} does not match its fingerprint on chain.`);
    sitting.sit(seat, bytes);
    // A browser that is out of room still serves the seat. It reads it again next time.
    await o.shelf.put(seat, bytes).catch(() => {});
    o.heard?.({ seat, at: 'ready', done: of, of });
  }
  return sitting;
}

const CACHE = 'quorum-seats';

/** Packed seats in the browser's own cache, one entry each. */
export const browserShelf = (name: string): Shelf => {
  const at = (seat: number) => `/kept/${name}/${seat}`, open = () => caches.open(CACHE);
  return {
    get: async (seat) => { const r = await (await open()).match(at(seat)); return r ? new Uint8Array(await r.arrayBuffer()) : null; },
    put: async (seat, bytes) => { await (await open()).put(at(seat), new Response(bytes)); },
  };
};

/** Gives the space back, but for the seats still held. */
export async function tidy(name: string, seats: number[]): Promise<void> {
  const has = new Set(seats.map((s) => `/kept/${name}/${s}`)), c = await caches.open(CACHE);
  await Promise.all((await c.keys()).filter((r) => !has.has(new URL(r.url).pathname)).map((r) => c.delete(r)));
}
