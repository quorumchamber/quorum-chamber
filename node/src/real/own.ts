// Seats an asker holds in the very tab they ask from. The machines here answer every call first, as always, and with each
// word the tab is sent what those seats were asked for it and the fingerprint of the right answer. So somebody can watch
// their own browser work on their own answer. Nobody else is ever sent a question's vectors by this.
import type { QBatch } from './arena.ts';
import { printOf, vectorOf } from './guests.ts';
import { seatCount, type ExpertCall, type MoeConfig } from './moe.ts';

/** Seats one tab may hold for this. Each is 13 MB to read. */
export const MOST_OWN = 4;
/** The seat, a token's vector for it, and the fingerprint of the answer. */
export type OwnCall = [seat: number, x: string, right: string];

/** Reads which seats a question names. Undefined when it names none. */
export function ownFrom(c: MoeConfig, v: unknown): number[] | undefined {
  if (v === undefined || (Array.isArray(v) && !v.length)) return undefined;
  const total = seatCount(c);
  if (!Array.isArray(v) || v.length > MOST_OWN || v.some((s) => !Number.isInteger(s) || s < 0 || s >= total)) throw new Error(`own is a list of at most ${MOST_OWN} seats, 0 to ${total - 1}`);
  return [...new Set(v as number[])];
}

export class Own {
  private due: { tok: number; call: OwnCall }[] = [];
  private readonly mine: ReadonlySet<number>;
  constructor(readonly seats: readonly number[]) { this.mine = new Set(seats); }

  /** Listens to a talk's calls and changes nothing about them. */
  hear(call: ExpertCall): ExpertCall {
    return async (layer, x: QBatch, jobs) => {
      const outs = await call(layer, x, jobs);
      jobs.forEach(({ seat, tok }, i) => {
        if (this.mine.has(seat)) this.due.push({ tok, call: [seat, vectorOf(x, tok).toString('base64'), printOf(new Uint8Array(outs[i].buffer, outs[i].byteOffset, outs[i].byteLength))] });
      });
      return outs;
    };
  }

  /** The calls of word `k` of a pass that wrote `n`. After the last one the pass is forgotten, with the words that were tried and thrown away. */
  of([k, n]: [number, number] = [0, 1]): OwnCall[] {
    const out = this.due.filter((d) => d.tok === k).map((d) => d.call);
    if (k >= n - 1) this.forget();
    return out;
  }
  /** Nothing is sent for the question itself, only for the words of the answer. */
  forget() { this.due = []; }
}
