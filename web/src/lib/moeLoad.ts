// Brings a model's seats into this browser: read from the model authors' files, packed here, checked against the root on
// chain, and kept so the next visit reads nothing. `loadMoe` is the live demo's model; glmTab.ts has the GLM ones.
import type { Checkpoint } from './checkpoint.ts';
import { cut, seatAt, type At } from './moeAt.ts';
import { MoeSeats, OLMOE, packSeat, partNames, print, readBytes, rootOf, tensorOf, type Shape } from './moe.ts';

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

/** What differs from one model to the next. */
export type Kind<S> = {
  total: number;
  /** Bytes read from the model's files for one seat. */
  of: number;
  /** Where all of a seat stands side by side in one file, if that is known, and how to take it apart. */
  at?: { of: (seat: number) => At | null; cut: (raw: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>[] };
  /** The seat's matrices in those files, and their sizes. */
  parts: (seat: number) => { name: string; rows: number; cols: number }[];
  pack: (raw: Uint8Array<ArrayBuffer>[]) => Uint8Array<ArrayBuffer>;
  print: (seat: number, bytes: Uint8Array) => Promise<Uint8Array>;
  sitting: S;
};

export const loadMoe = (shape: Shape, o: LoadOptions): Promise<MoeSeats> => loadSeats({
  total: shape.layers * shape.experts, ...(shape === OLMOE && { at: { of: seatAt, cut } }), of: readBytes(shape), sitting: new MoeSeats(shape), pack: (raw) => packSeat(raw, shape), print: (_, bytes) => print(bytes),
  parts: (seat) => partNames.map((part) => ({ name: tensorOf(shape, seat, part), ...(part === 'down_proj' ? { rows: shape.hidden, cols: shape.inter } : { rows: shape.inter, cols: shape.hidden }) })),
}, o);

export async function loadSeats<S extends { sit(seat: number, bytes: Uint8Array): void }>(k: Kind<S>, o: LoadOptions): Promise<S> {
  const { total, of, at, sitting } = k;
  if (o.prints.length !== total * 32 || !same(await rootOf(o.prints), o.root)) throw new Error('The list of fingerprints is not the one on chain.');
  for (const seat of o.seats) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= total) throw new Error(`There is no seat ${seat}.`);
    o.signal?.throwIfAborted();
    const right = o.prints.subarray(seat * 32, seat * 32 + 32), kept = await o.shelf.get(seat).catch(() => null);
    if (kept && same(await k.print(seat, kept), right)) {
      sitting.sit(seat, kept);
      o.heard?.({ seat, at: 'kept', done: of, of });
      continue;
    }
    let done = 0;
    o.from.heard = (n) => { done += n; o.heard?.({ seat, at: 'reading', done: Math.min(done, of), of }); };
    const place = at?.of(seat), raw = place ? at!.cut(await o.from.get(place.file, place.from, place.to)) : await Promise.all(k.parts(seat).map(async ({ name, rows, cols }) => {
      const e = await o.from.find(name);
      if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error(`Seat ${seat} is not laid out the way this model is.`);
      return o.from.get(e.file, e.from, e.to);
    }));
    o.signal?.throwIfAborted();
    const bytes = k.pack(raw);
    if (!same(await k.print(seat, bytes), right)) throw new Error(`Seat ${seat} does not match its fingerprint on chain.`);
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
