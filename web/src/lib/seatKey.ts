// The key this browser makes for its holder's apps. It is a signature by the key that serves the seats, so the wallet is
// not asked again; the node makes the same one (node/src/seat/key.ts, held together by node/test/web-seat-key.test.ts).
import { b58encode } from './b58.ts';

const DAY = 86_400_000;
export const GOOD_FOR = 30;
/** Tokens the demo writes for holders' own apps in a day, all seats together: about ten a second. */
export const TOKENS_A_DAY = 864_000;

export async function makeKey(machine: Uint8Array, sign: (m: Uint8Array) => Promise<Uint8Array>, until = Math.floor(Date.now() / DAY) + GOOD_FOR): Promise<string> {
  const text = `Quorum seat key\nmachine ${b58encode(machine)}\nlast day ${new Date(until * DAY).toISOString().slice(0, 10)}`, out = new Uint8Array(98);
  out.set(machine);
  out[32] = until >> 8; out[33] = until & 255;
  out.set(await sign(new TextEncoder().encode(text)), 34);
  return `qrm_${b58encode(out)}`;
}

/** A key for a friend: good for a week and for so many tokens a day of the holder's share. The node makes the same one. */
export const PASS_DAYS = 7;
export async function makePass(machine: Uint8Array, sign: (m: Uint8Array) => Promise<Uint8Array>, { tokens, number, until = Math.floor(Date.now() / DAY) + PASS_DAYS }: { tokens: number; number: number; until?: number }): Promise<string> {
  const parts = Math.max(1, Math.min(65_535, Math.floor(tokens / 100))), out = new Uint8Array(102);
  number &= 65_535;
  const text = `Quorum seat pass\nmachine ${b58encode(machine)}\nlast day ${new Date(until * DAY).toISOString().slice(0, 10)}\ntokens a day ${parts * 100}\nnumber ${number}`;
  out.set(machine);
  [until, parts, number].forEach((v, i) => { out[32 + 2 * i] = v >> 8; out[33 + 2 * i] = v & 255; });
  out.set(await sign(new TextEncoder().encode(text)), 38);
  return `qrp_${b58encode(out)}`;
}

/** What one friend's link lends of a share: two thousand tokens a day, or half of a smaller share. */
export const lends = (share: number) => Math.max(100, Math.min(2_000, Math.floor(share / 200) * 100));

/** What is left of the holder's share of today, as the floor counts it. `friends`: how many asked on it, and what they used. */
export type Share = { friends?: { asked: number; used: number }; model: string; seats: number; of: number; day: { tokens: number; used: number; left: number; resets: string } };

/** Null while the floor hasn't read these seats from Solana yet. */
export async function shareOf(floor: string, key: string, signal?: AbortSignal): Promise<Share | null> {
  const r = await fetch(`${floor}/v1/key`, { headers: { authorization: `Bearer ${key}` }, cache: 'no-store', signal });
  if (r.status === 403) return null;
  if (!r.ok) throw new Error(`floor ${r.status}`);
  return r.json();
}
