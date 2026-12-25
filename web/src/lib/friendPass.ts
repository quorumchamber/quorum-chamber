// A link from somebody who holds seats: it lets this browser ask on their share of the day. The link carries it after the
// #, which browsers keep to themselves, and this page puts it away and clears the address.
import { b58decode } from './b58.ts';

export const SEAT_PASS = 'qrp_';
const KEPT = 'quorum-friend', DAY = 86_400_000;

/** The last day a pass is good for and the tokens a day it lends, as it says itself. The floor is who checks it. */
export function passSays(pass: string): { until: number; tokens: number } | null {
  try {
    const b = b58decode(pass.slice(SEAT_PASS.length));
    return pass.startsWith(SEAT_PASS) && b.length === 102 ? { until: b[32] * 256 + b[33], tokens: (b[34] * 256 + b[35]) * 100 } : null;
  } catch {
    return null;
  }
}

const good = (pass: string | null, now = Date.now()) => (pass && (passSays(pass)?.until ?? 0) >= Math.floor(now / DAY) ? pass : undefined);

/** Takes the pass out of the address, if there is one. `old`: its last day is over. `broken`: some of the link got lost on the way. */
export function takePass(): 'taken' | 'old' | 'broken' | undefined {
  const pass = window.location.hash.slice(1);
  if (!pass.startsWith(SEAT_PASS)) return undefined;
  const came = !passSays(pass) ? 'broken' : good(pass) ? 'taken' : 'old';
  if (came === 'taken') try { localStorage.setItem(KEPT, pass); } catch { return undefined; }
  history.replaceState(null, '', window.location.pathname + window.location.search);
  return came;
}

export function friendPass(): string | undefined {
  try { return good(localStorage.getItem(KEPT)); } catch { return undefined; }
}

export function dropPass() { try { localStorage.removeItem(KEPT); } catch { /* nothing was kept */ } }
