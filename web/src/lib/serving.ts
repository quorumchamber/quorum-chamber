// The seats this browser is serving. It lives outside the page, so moving around the site doesn't stop it, and only one
// tab at a time does it: another one waits and takes over when the first is closed.
import { b58decode, b58encode } from './b58';
import { RELAY, places, standing, type Places } from './claim';
import { WORTH, balance, chainReads, empty, payOut, terms, type Signer } from './payout';
import { keptKey, readNotes, saveNotes, serveFor, signWith, type Kept } from './tabKey';
import { TabSeat, link, toySeats } from './tabSeat';

export type Serving = {
  /** off: this browser serves nothing. waiting: another tab has the seats. unread: Solana didn't answer. moved: the wallet's seats are on another machine now. */
  at: 'off' | 'starting' | 'waiting' | 'unread' | 'connecting' | 'open' | 'moved';
  wallet: string;
  address: string;
  seats: number[];
  calls: bigint;
  earned: bigint;
  /** Signed for and not collected yet. */
  due: bigint;
  /** Paid to the wallet so far, as the program counts it. */
  paid: bigint;
  /** Lamports this browser's key has for payout fees. */
  gas: bigint;
  busy: boolean;
  /** A payout failed because this browser's key has too little SOL left. */
  dry: boolean;
  /** Asked to stop while something is due that could not be collected. */
  stay: boolean;
  trouble: string;
};
export const OFF: Serving = { at: 'off', wallet: '', address: '', seats: [], calls: 0n, earned: 0n, due: 0n, paid: 0n, gas: 0n, busy: false, dry: false, stay: false, trouble: '' };

const PAY_MS = 600_000, READ_MS = 300_000;
let now = OFF, stopRun = () => {}, collectNow: (() => Promise<void>) | null = null;
const watching = new Set<() => void>();
const set = (more: Partial<Serving>) => {
  if ((Object.keys(more) as (keyof Serving)[]).every((k) => now[k] === more[k])) return;
  now = { ...now, ...more };
  watching.forEach((f) => f());
};
export const serving = { get: () => now, watch: (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; } };

const rest = (ms: number, signal: AbortSignal) => new Promise<void>((done) => { const t = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true }); });

/** Asks again until Solana answers or this run is over. */
async function patiently<T>(ask: () => Promise<T>, signal: AbortSignal): Promise<T | null> {
  for (let ms = 2_000; !signal.aborted; ms = Math.min(ms * 2, 60_000)) {
    try { return await ask(); } catch { if (!signal.aborted) set({ at: 'unread' }); }
    await rest(ms, signal);
  }
  return null;
}

async function hold(kept: Kept, mint: string, signal: AbortSignal, fresh: boolean) {
  const wallet = b58decode(kept.wallet!), by: Signer = { raw: kept.raw, sign: signWith(kept) }, at: Places = await places(wallet, mint);
  const mine = async () => { const st = await standing(wallet, kept.raw, at); return st.node && b58encode(st.node.nodeKey) === kept.address && st.node.seats.length ? st.node : null; };
  // Right after a claim, the server that answers may not have seen it yet.
  let early = fresh ? 5 : 0;
  const start = await patiently(async () => { const got = await Promise.all([mine(), terms(at)]); if (!got[0] && early-- > 0) throw new Error('not there yet'); return got; }, signal);
  if (!start || signal.aborted) return;
  const [node, t] = start;
  if (!node) return set({ at: 'moved' });
  const name = b58encode(at.node), seat = new TabSeat({ node: name, runtime: toySeats(node.seats), pricePerMCalls: t.pricePerMCalls, reads: chainReads(at, t), notes: await readNotes(name), save: (n) => saveNotes(name, n) });
  const seen = new Map<string, bigint>();
  const tally = () => {
    let calls = 0n, earned = 0n, due = 0n;
    for (const [tab, l] of seat.ledgers) { calls += l.calls; earned += seat.owed(l); const left = (l.best?.cumulative ?? 0n) - (seen.get(tab) ?? 0n); if (left > 0n) due += left; }
    set({ calls, earned, due });
  };
  let paying: Promise<void> | null = null;
  const pay = () => (paying ??= (async () => {
    set({ busy: true, stay: false });
    try {
      const { paid, failed } = await payOut(at, by, wallet, seat.ledgers, seen, (tab) => seat.forget(tab)), gas = await balance(kept.raw).catch(() => now.gas);
      set({ gas, paid: now.paid + paid.reduce((n, p) => n + p.micro, 0n), dry: failed > 0 && gas < 3_000_000n, trouble: failed ? 'A payout did not go through. It is tried again in ten minutes.' : '' });
      tally();
    } finally {
      set({ busy: false });
      paying = null;
    }
  })());
  collectNow = pay;
  set({ seats: node.seats, paid: node.settled, at: 'connecting' });
  tally();
  const l = link({ relay: RELAY, address: kept.address, sign: by.sign, hear: (...call) => seat.hear(...call), onReach: (r) => { if (!signal.aborted) set({ at: r }); } });
  const look = () => { if (document.visibilityState === 'visible') l.look(); };
  const timers = [setInterval(tally, 1000), setInterval(() => void pay(), PAY_MS), setInterval(() => void mine().then((n) => {
    if (signal.aborted) return;
    if (!n) { set({ at: 'moved' }); stopRun(); } else if (n.seats.join() !== node.seats.join()) void resume(mint);
  }, () => {}), READ_MS)];
  window.addEventListener('online', look);
  document.addEventListener('visibilitychange', look);
  void pay();
  await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
  timers.forEach(clearInterval);
  window.removeEventListener('online', look);
  document.removeEventListener('visibilitychange', look);
  collectNow = null;
  l.stop();
}

/** Serves the seats this browser's key has, if a wallet has given it any. Called again, it starts over with what the chain says now. `fresh`: they were claimed a moment ago. */
export async function resume(mint: string, fresh = false): Promise<void> {
  stopRun();
  const ctl = new AbortController(), { signal } = ctl;
  stopRun = () => ctl.abort();
  const kept = await keptKey().catch(() => null);
  if (signal.aborted) return;
  if (!kept?.wallet) return set(OFF);
  set({ ...OFF, at: 'starting', wallet: kept.wallet, address: kept.address });
  const slow = setTimeout(() => { if (!signal.aborted) set({ at: 'waiting' }); }, 1500);
  await navigator.locks.request('quorum-seat', { signal }, () => { clearTimeout(slow); set({ at: 'starting' }); return hold(kept, mint, signal, fresh); }).catch(() => {});
  clearTimeout(slow);
}

export const collect = () => collectNow?.();

/**
 * Stops serving here: collects what is due and gives the wallet back the SOL this browser's key had left. The seats stay
 * the wallet's. If something is due and could not be collected it says so and stays, unless it is told to go `anyway`.
 */
export async function leave(anyway = false): Promise<void> {
  const kept = await keptKey();
  if (!kept?.wallet) return set(OFF);
  if (!anyway) {
    await collectNow?.();
    if (now.due > WORTH) return set({ stay: true });
  }
  set({ busy: true, trouble: '' });
  try {
    await empty({ raw: kept.raw, sign: signWith(kept) }, b58decode(kept.wallet));
  } catch {
    return set({ busy: false, trouble: 'Solana did not take the transfer, so nothing has stopped. Try again in a moment.' });
  }
  stopRun();
  await serveFor(null);
  set(OFF);
}
