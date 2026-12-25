// A key for apps, made by the machine that holds the seats. That machine's own key already stands on Solana next to the
// wallet whose seats it serves, so what it signs proves a right to them: nobody makes an account, and the wallet signs
// nothing new. A floor checks the signature and reads the rest from the chain, so it keeps no list of keys and no secret.
//
// A seat is a share of what the model can say in a day. Its holder's apps go ahead of everybody else's up to that share,
// and wait in the same line as them after it.
//
// The same machine can sign a pass: a key for a friend, good for a week and for so many tokens a day of the holder's
// share. The friend needs no wallet, and what a pass uses is counted against both.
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

export const SEAT_PASS = 'qrp_';
export const PASS_DAYS = 7;
const PASS_SIZE = 32 + 2 + 2 + 2 + 64, STEP = 100;

/** What a pass gives. `tokens` a day, in hundreds; `number` tells the holder's passes apart. */
export type Gift = { tokens: number; number: number; until: number };

export const passText = (machine: string, g: Gift) => new TextEncoder().encode(`Quorum seat pass\nmachine ${machine}\nlast day ${new Date(g.until * DAY).toISOString().slice(0, 10)}\ntokens a day ${g.tokens}\nnumber ${g.number}`);

export async function makePass(machine: Uint8Array, sign: (m: Uint8Array) => Uint8Array | Promise<Uint8Array>, { tokens, number, until = today() + PASS_DAYS }: Omit<Gift, 'until'> & { until?: number }): Promise<string> {
  const out = new Uint8Array(PASS_SIZE), parts = Math.max(1, Math.min(65_535, Math.floor(tokens / STEP))), g = { tokens: parts * STEP, number: number & 65_535, until };
  out.set(machine);
  [g.until, parts, g.number].forEach((v, i) => { out[32 + 2 * i] = v >> 8; out[33 + 2 * i] = v & 255; });
  out.set(await sign(passText(bs58.encode(machine), g)), 38);
  return SEAT_PASS + bs58.encode(out);
}

/** The machine whose seats a pass lends, and how much of them. */
export function readPass(pass: string, now = Date.now()): { machine: string } & Gift {
  let b: Uint8Array;
  try { b = bs58.decode(pass.slice(SEAT_PASS.length)); } catch { b = new Uint8Array(0); }
  const no = (why: string) => new Refused(why, 401, 'invalid_api_key');
  if (!pass.startsWith(SEAT_PASS) || b.length !== PASS_SIZE) throw no('that is not a whole link; ask your friend to copy it again');
  const at = (i: number) => b[i] * 256 + b[i + 1], machine = bs58.encode(b.subarray(0, 32)), g = { until: at(32), tokens: at(34) * STEP, number: at(36) };
  if (!ed25519Verify(b.subarray(0, 32), passText(machine, g), b.subarray(38))) throw no('no machine signed that link; ask your friend to copy it again');
  if (g.until < today(now)) throw no('that link has run out; your friend can make another');
  return { machine, ...g };
}

/** What a floor knows of the machine behind a key. `quietMs`: how long it hasn't answered, or null while it does. */
export type Held = { wallet: string; seats: number; short: boolean; quietMs: number | null };
/** `who`: the wallet, or the wallet and the number of the friend it lent to. */
export type Pass = { wallet: string; who: string; seats: number; share: number; until: number; gift?: Gift };
export type LaneOptions = {
  /** Seats of the whole model, and the tokens it can read and write in a day. */
  of: number; tokensADay: number;
  held: (machine: string) => Held | null;
  now?: () => number;
};

const AT_ONCE = 2;

export class SeatLane {
  private spent = new Map<string, number>();
  private day = 0;
  private readonly now: () => number;

  constructor(private readonly o: LaneOptions) { this.now = o.now ?? Date.now; }

  /** Who is asking, from the header an app sends its key in. Null for anybody without a seat key: apps send all sorts of things there. */
  read(authorization: string | undefined): Pass | null {
    const key = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    const gift = key?.startsWith(SEAT_PASS) ? readPass(key, this.now()) : undefined;
    if (!gift && !key?.startsWith(SEAT_KEY)) return null;
    const { machine, until } = gift ?? readKey(key!, this.now()), h = this.o.held(machine);
    if (!h) throw new Refused('the machine that made this key holds no seat here; if you claimed a moment ago, try again in a minute', 403, 'no_seat');
    if (h.short) throw new Refused('the wallet behind this key holds too few tokens for its seats', 403, 'no_seat');
    if (h.quietMs !== null && h.quietMs > DAY) throw new Refused('these seats have been closed for over a day; open them again and the key works', 403, 'seats_closed');
    return { wallet: h.wallet, who: gift ? `${h.wallet}/${gift.number}` : h.wallet, seats: h.seats, until, share: Math.floor((this.o.tokensADay * h.seats) / this.o.of), ...(gift && { gift }) };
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

  private used(who: string) {
    const day = today(this.now());
    if (day !== this.day) { this.day = day; this.spent = new Map(); }
    return this.spent.get(who) ?? 0;
  }

  /** What is left today: of the holder's share, and for a friend also of what the holder lent. */
  private left = (p: Pass) => Math.max(0, Math.min(p.share - this.used(p.wallet), p.gift ? p.gift.tokens - this.used(p.who) : Infinity));

  /** Whether this holder's share of today, or the part a friend was lent, still has something in it. */
  ahead = (p: Pass) => this.left(p) > 0;

  /** Whether as many of these questions are going first as may at once: two of the holder's own, and two of all their friends'. */
  full = (p: Pass, jobs: readonly { seat?: string }[]) => jobs.filter((j) => (p.gift ? j.seat?.startsWith(`${p.wallet}/`) : j.seat === p.wallet)).length >= AT_ONCE;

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
      end: () => { for (const who of new Set([p.wallet, p.who])) { const used = this.used(who); this.spent.set(who, used + tokens); } tokens = 0; out.end(); },
    };
  }

  view(p: Pass) {
    const used = this.used(p.who), lent = [...this.spent].filter(([who]) => who.startsWith(`${p.wallet}/`));
    return { ...(p.gift ? { lent: true } : { wallet: p.wallet, friends: { asked: lent.length, used: lent.reduce((n, [, v]) => n + v, 0) } }), seats: p.seats, of: this.o.of, day: { tokens: p.gift ? Math.min(p.gift.tokens, p.share) : p.share, used, left: this.left(p), resets: new Date((this.day + 1) * DAY).toISOString() }, goodUntil: new Date((p.until + 1) * DAY).toISOString() };
  }
}
