// What a running seat says about its work: the first call the moment it comes, then a line at most once a minute for as
// long as calls keep coming. A quiet seat stays quiet.
import type { Seat } from './server.ts';

/** Everything this seat has answered and what that comes to, over every tab it has kept a tally for. */
export function worked(seat: Seat): { calls: bigint; owed: bigint } {
  let calls = 0n, owed = 0n;
  for (const l of seat.ledgers.values()) {
    calls += l.calls;
    // A floor may pay more than the program's price: what it signed for counts then.
    const due = seat.owed(l), signed = l.best?.cumulative ?? 0n;
    owed += signed > due ? signed : due;
  }
  return { calls, owed };
}

const count = (n: bigint) => `${n.toLocaleString('en-US')} ${n === 1n ? 'call' : 'calls'}`;

/** `usd` writes an amount of micro USDC. An amount too small for one is left out. Stops when the returned function is called. */
export function narrate(seat: Seat, say: (line: string) => void, usd: (micro: bigint) => string, { everyMs = 1000, restMs = 60_000 } = {}): () => void {
  let told = worked(seat), at = -Infinity;
  const timer = setInterval(() => {
    const now = worked(seat);
    if (now.calls === told.calls || Date.now() - at < restMs) return;
    const calls = now.calls - told.calls;
    const more = now.owed - told.owed;
    say(`answered ${count(calls)}${more ? `, worth ${usd(more)}` : ''}${calls === now.calls ? '' : `; ${count(now.calls)}${now.owed ? ` and ${usd(now.owed)}` : ''} in all`}`);
    told = now;
    at = Date.now();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
