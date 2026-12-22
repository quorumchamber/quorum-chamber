// What a holder wants to know about their own seats, in a few lines: which ones they hold, whether the wallet still
// backs them, whether floors can reach them, and what they have been paid.
import type { ConfigAccount, NodeAccount } from '../chain/program.ts';
import { seated } from '../pricing.ts';

/** 0,1,2,5,7,8 -> "0-2, 5, 7-8" */
export function ranges(seats: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < seats.length; ) {
    let j = i;
    while (j + 1 < seats.length && seats[j + 1] === seats[j] + 1) j++;
    out.push(j === i ? `${seats[i]}` : `${seats[i]}-${seats[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}

/** Whole tokens, rounded down, so a wallet a hair short never reads as enough. */
const tokens = (raw: bigint, decimals: number) => (raw / 10n ** BigInt(decimals)).toLocaleString('en-US');
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
const ago = (from: bigint, now: number) => {
  const m = Math.max(0, Math.floor((now - Number(from)) / 60));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return m < 48 * 60 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`;
};

export type SeatsReport = {
  wallet: string;
  model: string;
  seats: number[];
  node: Pick<NodeAccount, 'nodeKey' | 'endpoint' | 'seatCount' | 'frontCount' | 'settled' | 'redeems' | 'lastSettledAt'>;
  cfg: Pick<ConfigAccount, 'seatUnit' | 'frontMin'>;
  /** What the wallet holds of the network token, or null before that token is set on chain. */
  held: bigint | null;
  decimals: number;
  keyLamports: number;
  reachable: boolean;
  /** Unix seconds. */
  now: number;
};

export function seatsReport(r: SeatsReport): string[] {
  const { node, cfg, held } = r;
  const line = (k: string, v: string) => `${k.padEnd(11)}${v}`;
  const out = [line('seats', `${node.seatCount} of ${r.model}: ${ranges(r.seats) || 'none'}${node.frontCount ? ` (${node.frontCount} on the front bench)` : ''}`)];
  if (held !== null) {
    const need = seated(cfg, node.seatCount, 0, held) ? cfg.frontMin : BigInt(node.seatCount) * cfg.seatUnit;
    out.push(line('wallet', `${r.wallet} holds ${tokens(held, r.decimals)} tokens, room for ${(held / cfg.seatUnit).toLocaleString('en-US')} seats`));
    out.push(line('seated', seated(cfg, node.seatCount, node.frontCount, held) ? 'yes' : `no: these seats need ${tokens(need, r.decimals)} tokens in the wallet, and payouts wait until it has them`));
  }
  out.push(line('reachable', r.reachable ? 'yes, floors can call this machine' : 'no: is the node running on it? quorum join, or quorum seat, starts it'));
  out.push(line('paid', node.redeems === 0n ? '$0 so far' : `${usd(node.settled)} in ${node.redeems} ${node.redeems === 1n ? 'payout' : 'payouts'}, the last one ${ago(node.lastSettledAt, r.now)}`));
  out.push(line('node key', `${node.nodeKey.toBase58()} has ${(r.keyLamports / 1e9).toFixed(4)} SOL for payout fees${r.keyLamports < 100_000 ? ': send it a little' : ''}`));
  return out;
}
