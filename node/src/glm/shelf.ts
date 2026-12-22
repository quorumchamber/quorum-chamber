// Where a machine keeps the GLM-5.2 seats it holds. A seat already on disk is used as it is; one that is missing is read
// out of the model's published files and packed here, so nobody has to host packed copies for anybody else.
//
// What a seat must be comes from the chain: the model account holds the root over all 19,200 fingerprints. The list of
// fingerprints itself can come from anywhere, because it only counts if it adds up to that root.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { leafHash, merkleTree } from '../model/merkle.ts';
import type { Checkpoint } from './checkpoint.ts';
import { GLM_EXPERT, packExpert, seatBytes, type ExpertShape } from './q4.ts';
import type { SeatBlob } from './runtime.ts';
import { expertWeights, type Weights } from './trial.ts';

const PRINT = 32;
export const seatFile = (dir: string, seat: number) => join(dir, `${seat}.q4`);

/** Written whole or not at all: a machine that stops halfway leaves no half seat behind. */
export function keepSeat(dir: string, seat: number, bytes: Uint8Array): string {
  const file = seatFile(dir, seat), part = `${file}.part`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(part, bytes);
  renameSync(part, file);
  return file;
}

export type ShelfOptions = {
  dir: string;
  source: Checkpoint;
  /** Every seat's 32-byte fingerprint, in seat order. */
  prints: Uint8Array;
  /** The weights root in the model's account. */
  root: Uint8Array;
  /** The seats this machine will ask for, so the next one can be read while this one is packed. */
  seats?: number[];
  shape?: ExpertShape;
  onSeat?: (seat: number, from: 'disk' | 'model') => void;
};

export class SeatShelf {
  private readonly tree: ReturnType<typeof merkleTree>;
  private readonly prints: Buffer[];
  private readonly shape: ExpertShape;
  private ahead: { seat: number; weights: Promise<Weights> } | null = null;
  /** Seats whose file was checked since this start. Reading one again doesn't check it again. */
  private readonly good = new Set<number>();

  constructor(private readonly o: ShelfOptions) {
    const all = Buffer.from(o.prints);
    if (!all.length || all.length % PRINT) throw new Error('the list of seat fingerprints is cut short');
    this.prints = Array.from({ length: all.length / PRINT }, (_, i) => all.subarray(i * PRINT, (i + 1) * PRINT));
    this.tree = merkleTree(this.prints);
    if (!this.tree.root.equals(Buffer.from(o.root))) throw new Error('the list of seat fingerprints does not add up to the root on chain');
    this.shape = o.shape ?? GLM_EXPERT;
  }

  private onDisk(seat: number): Buffer | null {
    try {
      const bytes = readFileSync(seatFile(this.o.dir, seat));
      if (bytes.length !== seatBytes(this.shape) || !(this.good.has(seat) || leafHash(seat, bytes).equals(this.prints[seat]))) return null;
      this.good.add(seat);
      return bytes;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  private read(seat: number): Promise<Weights> {
    const weights = expertWeights(this.o.source, seat, this.shape);
    weights.catch(() => {});
    return weights;
  }

  /** One seat, checked. For `GlmRuntime.load`. */
  seat = async (seat: number): Promise<SeatBlob> => {
    if (!this.prints[seat]) throw new Error(`the model has seats 0-${this.prints.length - 1}, not ${seat}`);
    const kept = this.onDisk(seat);
    if (kept) { this.o.onSeat?.(seat, 'disk'); return { bytes: kept, proof: this.tree.proof(seat) }; }
    const w = await (this.ahead?.seat === seat ? this.ahead.weights : this.read(seat)), order = this.o.seats ?? [];
    const next = order.slice(order.indexOf(seat) + 1).find((s) => this.prints[s] && !existsSync(seatFile(this.o.dir, s)));
    this.ahead = next !== undefined && order.includes(seat) ? { seat: next, weights: this.read(next) } : null;
    const bytes = packExpert(w.g, w.u, w.d, this.shape);
    if (!leafHash(seat, bytes).equals(this.prints[seat])) throw new Error(`seat ${seat}: what this machine packed is not the seat on chain, so it was not kept`);
    keepSeat(this.o.dir, seat, bytes);
    this.o.onSeat?.(seat, 'model');
    return { bytes, proof: this.tree.proof(seat) };
  };
}
