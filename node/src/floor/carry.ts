// A tab's tally runs across every `quorum ask` on it. Each node's call count is saved after a run and picked up by
// the next, so the next voucher covers every call on the tab so far and not only the calls of this run.
import type { PublicKey } from '@solana/web3.js';
import { decodeVoucher, usageHash, verifyVoucher } from '../chain/voucher.ts';
import type { Replica } from './swarm.ts';

export type CallCounts = Record<string, string>;

/** Starts each replica from the calls already made to it on this tab, as already paid by earlier vouchers. */
export function resumeCalls(replicas: Replica[], saved: CallCounts | undefined, owed: (r: Replica) => bigint) {
  for (const r of replicas) {
    r.calls = BigInt(saved?.[r.address.toBase58()] ?? '0');
    r.paid = owed(r);
  }
}

/** The saved counts with this run's totals written over them. */
export function callCounts(replicas: Replica[], saved: CallCounts | undefined): CallCounts {
  const out: CallCounts = { ...(saved ?? {}) };
  for (const r of replicas) if (r.calls > 0n) out[r.address.toBase58()] = r.calls.toString();
  return out;
}

/**
 * Starts each replica from the last voucher this tab's key signed for it, as the replica itself hands it back: for a floor
 * that keeps nothing on disk. A voucher can't be made up, and a replica that keeps one back only starts lower itself.
 */
export async function recallCalls(replicas: Replica[], tab: PublicKey, sessionKey: PublicKey, owed: (r: Replica, calls: bigint) => bigint) {
  await Promise.all(replicas.map(async (r) => {
    r.calls = r.paid = 0n;
    try {
      const res = await fetch(`${r.endpoint}/v1/pay`, { method: 'POST', headers: { 'x-quorum-tab': tab.toBase58() }, signal: AbortSignal.timeout(20_000) });
      const { voucher } = (await res.json()) as { voucher?: string | null };
      if (!res.ok || !voucher) return;
      const v = decodeVoucher(voucher);
      if (!verifyVoucher(sessionKey, tab, r.address, v)) return;
      // The voucher names an amount, and its hash the calls behind it: the first count that comes to the amount, or one of the few after it.
      let lo = 0n, hi = 1n;
      while (owed(r, hi) < v.cumulative) hi *= 2n;
      while (lo < hi) { const mid = (lo + hi) / 2n; if (owed(r, mid) < v.cumulative) lo = mid + 1n; else hi = mid; }
      let calls = lo;
      for (let n = lo; n < lo + 1_000n && owed(r, n) === v.cumulative; n++) if (usageHash(tab, r.address, n).equals(v.usageHash)) { calls = n; break; }
      r.calls = calls;
      r.paid = v.cumulative;
    } catch { /* away, or not a seat that hands vouchers back: it starts from nothing */ }
  }));
}

/** Never starts a replica below the calls this side knows it signed for. One that is away can't hand its voucher back, and is owed them all the same. */
export function keepCalls(replicas: Replica[], signed: CallCounts | undefined, owed: (r: Replica, calls: bigint) => bigint) {
  for (const r of replicas) {
    const had = BigInt(signed?.[r.address.toBase58()] ?? '0');
    if (had > r.calls) { r.calls = had; r.paid = owed(r, had); }
  }
}
