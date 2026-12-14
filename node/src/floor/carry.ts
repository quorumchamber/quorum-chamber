// A tab's tally runs across every `quorum ask` on it. Each node's call count is saved after a run and picked up by
// the next, so the next voucher covers every call on the tab so far and not only the calls of this run.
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
