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

/** What is left of the holder's share of today, as the floor counts it. */
export type Share = { model: string; seats: number; of: number; day: { tokens: number; used: number; left: number; resets: string } };

/** Null while the floor hasn't read these seats from Solana yet. */
export async function shareOf(floor: string, key: string, signal?: AbortSignal): Promise<Share | null> {
  const r = await fetch(`${floor}/v1/key`, { headers: { authorization: `Bearer ${key}` }, cache: 'no-store', signal });
  if (r.status === 403) return null;
  if (!r.ok) throw new Error(`floor ${r.status}`);
  return r.json();
}
