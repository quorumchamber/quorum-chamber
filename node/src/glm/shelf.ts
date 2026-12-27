// Where a machine keeps the seats it holds. A seat already on disk is used as it is; one that is missing is read
// out of the model's published files and packed here, so nobody has to host packed copies for anybody else.
//
// What a seat must be comes from the chain: the model account holds the root over all its fingerprints. The list of
// fingerprints itself can come from anywhere, because it only counts if it adds up to that root.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { leafHash, merkleTree } from '../model/merkle.ts';
import type { Checkpoint } from './checkpoint.ts';
import { GLM_EXPERT, packExpert, seatBytes, type ExpertShape } from './q4.ts';
import type { SeatBlob } from './runtime.ts';
import { expertWeights, type Weights } from './trial.ts';

/** Bytes of a seat's fingerprint. */
export const PRINT = 32;
export const seatFile = (dir: string, seat: number, ending = 'q4') => join(dir, `${seat}.${ending}`);

/** Written whole or not at all: a machine that stops halfway leaves no half seat behind. */
export function keepSeat(dir: string, seat: number, bytes: Uint8Array, ending?: string): string {
  const file = seatFile(dir, seat, ending), part = `${file}.part`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(part, bytes);
  renameSync(part, file);
  return file;
}

/** How one model's seats are made from its published files: what is read, how it is packed, and the print of the result. */
export type Make<W> = {
  /** Bytes of a packed seat. */
  bytes: number;
  read: (seat: number) => Promise<W>;
  pack: (weights: W) => Uint8Array;
  print: (seat: number, bytes: Uint8Array) => Buffer;
  /** What its files end with. */
  ending: string;
};
export const glmSeats = (source: Checkpoint, shape: ExpertShape = GLM_EXPERT): Make<Weights> => ({
  bytes: seatBytes(shape), read: (seat) => expertWeights(source, seat, shape), pack: (w) => packExpert(w.g, w.u, w.d, shape), print: leafHash, ending: 'q4',
});

export type ShelfOptions<W> = {
  dir: string;
  make: Make<W>;
  /** Every seat's 32-byte fingerprint, in seat order. */
  prints: Uint8Array;
  /** The weights root in the model's account. */
  root: Uint8Array;
  /** The seats this machine will ask for, so the next one can be read while this one is packed. */
  seats?: number[];
  onSeat?: (seat: number, from: 'disk' | 'model') => void;
};

export class SeatShelf<W> {
  private readonly tree: ReturnType<typeof merkleTree>;
  private readonly prints: Buffer[];
  private ahead: { seat: number; weights: Promise<W> } | null = null;
  /** Seats whose file was checked since this start. Reading one again doesn't check it again. */
  private readonly good = new Set<number>();

  constructor(private readonly o: ShelfOptions<W>) {
    const all = Buffer.from(o.prints);
    if (!all.length || all.length % PRINT) throw new Error('the list of seat fingerprints is cut short');
    this.prints = Array.from({ length: all.length / PRINT }, (_, i) => all.subarray(i * PRINT, (i + 1) * PRINT));
    this.tree = merkleTree(this.prints);
    if (!this.tree.root.equals(Buffer.from(o.root))) throw new Error('the list of seat fingerprints does not add up to the root on chain');
  }

  private onDisk(seat: number): Buffer | null {
    const { make } = this.o;
    try {
      const bytes = readFileSync(seatFile(this.o.dir, seat, make.ending));
      if (bytes.length !== make.bytes || !(this.good.has(seat) || make.print(seat, bytes).equals(this.prints[seat]))) return null;
      this.good.add(seat);
      return bytes;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /** One seat, checked, right where it is needed: from the disk without a copy in between, or from the model when it isn't there. `sure`: it was checked before. */
  into = async (seat: number, to: Uint8Array, sure = false): Promise<void> => {
    const { make, dir } = this.o;
    let fd: number | null = null, n = 0;
    try {
      fd = openSync(seatFile(dir, seat, make.ending), 'r');
      if (fstatSync(fd).size === make.bytes) for (let got = 1; n < make.bytes && got; n += got) got = readSync(fd, to, n, make.bytes - n, n);
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; } finally { if (fd !== null) closeSync(fd); }
    if (n === make.bytes && (sure || this.good.has(seat) || (this.prints[seat] && make.print(seat, to).equals(this.prints[seat])))) { this.good.add(seat); return; }
    to.set((await this.seat(seat)).bytes);
  };

  private read(seat: number): Promise<W> {
    const weights = this.o.make.read(seat);
    weights.catch(() => {});
    return weights;
  }

  /** One seat, checked, for the runtime that will hold it. */
  seat = async (seat: number): Promise<SeatBlob> => {
    if (!this.prints[seat]) throw new Error(`the model has seats 0-${this.prints.length - 1}, not ${seat}`);
    const kept = this.onDisk(seat), { make, dir } = this.o;
    if (kept) { this.o.onSeat?.(seat, 'disk'); return { bytes: kept, proof: this.tree.proof(seat) }; }
    const w = await (this.ahead?.seat === seat ? this.ahead.weights : this.read(seat)), order = this.o.seats ?? [];
    const next = order.slice(order.indexOf(seat) + 1).find((s) => this.prints[s] && !existsSync(seatFile(dir, s, make.ending)));
    this.ahead = next !== undefined && order.includes(seat) ? { seat: next, weights: this.read(next) } : null;
    const bytes = make.pack(w);
    if (!make.print(seat, bytes).equals(this.prints[seat])) throw new Error(`seat ${seat}: what this machine packed is not the seat on chain, so it was not kept`);
    keepSeat(dir, seat, bytes, make.ending);
    this.o.onSeat?.(seat, 'model');
    return { bytes, proof: this.tree.proof(seat) };
  };
}
