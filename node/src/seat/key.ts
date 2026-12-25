// A key for apps, made by the machine that holds the seats. That machine's own key already stands on Solana next to the
// wallet whose seats it serves, so what it signs proves a right to them: nobody makes an account, and the wallet signs
// nothing new. A floor checks the signature and reads the rest from the chain, so it keeps no list of keys and no secret.
//
// A seat is a share of what the model can say in a day. Its holder's apps go ahead of everybody else's up to that share,
// and wait in the same line as them after it.
import { ed25519Verify } from '../keys.ts';
import { Refused } from '../openai.ts';
import type { Out } from '../http.ts';
import bs58 from 'bs58';

export const SEAT_KEY = 'qrm_';
const DAY = 86_400_000, SIZE = 32 + 2 + 64;
/** A key is good for this many days, and the machine makes a new one whenever it is asked. */
export const GOOD_FOR = 30;
export const today = (now = Date.now()) => Math.floor(now / DAY);

/** What the machine signs: words, so it can never be a transaction. `until` counts days since 1970 and is the last good one. */
export const keyText = (machine: string, until: number) => new TextEncoder().encode(`Quorum seat key\nmachine ${machine}\nlast day ${new Date(until * DAY).toISOString().slice(0, 10)}`);

export async function makeKey(machine: Uint8Array, sign: (m: Uint8Array) => Uint8Array | Promise<Uint8Array>, until = today() + GOOD_FOR): Promise<string> {
  const out = new Uint8Array(SIZE);
  out.set(machine);
  out[32] = until >> 8; out[33] = until & 255;
  out.set(await sign(keyText(bs58.encode(machine), until)), 34);
  return SEAT_KEY + bs58.encode(out);
}

/** The machine a key speaks for. */
export function readKey(key: string, now = Date.now()): { machine: string; until: number } {
  let b: Uint8Array;
  try { b = bs58.decode(key.slice(SEAT_KEY.length)); } catch { b = new Uint8Array(0); }
  const no = (why: string) => new Refused(why, 401, 'invalid_api_key');
  if (!key.startsWith(SEAT_KEY) || b.length !== SIZE) throw no('that is not a whole seat key; copy it again from the page where your seats are open');
  const machine = bs58.encode(b.subarray(0, 32)), until = b[32] * 256 + b[33];
  if (!ed25519Verify(b.subarray(0, 32), keyText(machine, until), b.subarray(34))) throw no('no machine signed that key; copy it again from the page where your seats are open');
  if (until < today(now)) throw no('that key has run out; the page where your seats are open has a new one');
  return { machine, until };
}

/** What a floor knows of the machine behind a key. `quietMs`: how long it hasn't answered, or null while it does. */
export type Held = { wallet: string; seats: number; short: boolean; quietMs: number | null };
export type Pass = { wallet: string; seats: number; share: number; until: number };
export type LaneOptions = {
  /** Seats of the whole model, and the tokens it can read and write in a day. */
  of: number; tokensADay: number;
  held: (machine: string) => Held | null;
  now?: () => number;
};

export class SeatLane {
  private spent = new Map<string, number>();
  private day = 0;
  private readonly now: () => number;

  constructor(private readonly o: LaneOptions) { this.now = o.now ?? Date.now; }

  /** Who is asking, from the header an app sends its key in. Null for anybody without a seat key: apps send all sorts of things there. */
  read(authorization: string | undefined): Pass | null {
    const key = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    if (!key?.startsWith(SEAT_KEY)) return null;
    const { machine, until } = readKey(key, this.now()), h = this.o.held(machine);
    if (!h) throw new Refused('the machine that made this key holds no seat here; if you claimed a moment ago, try again in a minute', 403, 'no_seat');
    if (h.short) throw new Refused('the wallet behind this key holds too few tokens for its seats', 403, 'no_seat');
    if (h.quietMs !== null && h.quietMs > DAY) throw new Refused('these seats have been closed for over a day; open them again and the key works', 403, 'seats_closed');
    return { wallet: h.wallet, seats: h.seats, until, share: Math.floor((this.o.tokensADay * h.seats) / this.o.of) };
  }

  /** The same for a question asked on the site, which sends the key by itself: one that no longer counts goes in line with everybody. */
  known(authorization: string | undefined): Pass | null {
    try {
      return this.read(authorization);
    } catch (e) {
      if (e instanceof Refused) return null;
      throw e;
    }
  }

  private used(wallet: string) {
    const day = today(this.now());
    if (day !== this.day) { this.day = day; this.spent = new Map(); }
    return this.spent.get(wallet) ?? 0;
  }

  /** Whether this holder's share of today still has something in it. */
  ahead = (p: Pass) => this.used(p.wallet) < p.share;

  /** Counts an answer against the share, as it is read and said. */
  count(p: Pass, out: Out): Out {
    let tokens = 0;
    return {
      event: (name, data) => {
        const d = data as { promptTokens?: number; read?: number; known?: number; stop?: boolean };
        if (name === 'start') tokens += d.promptTokens ?? (d.read ?? 0) - (d.known ?? 0);
        if ((name === 'token' || name === 'word') && !d.stop) tokens++;
        out.event(name, data);
      },
      end: () => { const used = this.used(p.wallet); this.spent.set(p.wallet, used + tokens); tokens = 0; out.end(); },
    };
  }

  view(p: Pass) {
    const used = this.used(p.wallet);
    return { wallet: p.wallet, seats: p.seats, of: this.o.of, day: { tokens: p.share, used, left: Math.max(0, p.share - used), resets: new Date((this.day + 1) * DAY).toISOString() }, goodUntil: new Date((p.until + 1) * DAY).toISOString() };
  }
}
