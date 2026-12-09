// What a tab owes a node: expert calls times the price, less the holder rate the payer's wallet earns.
import { PublicKey } from '@solana/web3.js';
import type { ConfigAccount } from './chain/program.ts';

export const BP = 10_000n;

/** Micro-units of the settlement token owed for `calls` expert calls at `pricePerMCalls` per million, after the rate. */
export function owedMicro(calls: bigint, pricePerMCalls: bigint, discountBp: number): bigint {
  return (calls * pricePerMCalls * (BP - BigInt(discountBp))) / (BP * 1_000_000n);
}

/** The holder rate for a wallet that holds `held` of the network token. Zero until the token exists. */
export function holderRateBp(cfg: Pick<ConfigAccount, 'seatMint' | 'tier1Min' | 'tier1Bp' | 'tier2Min' | 'tier2Bp'>, held: bigint): number {
  if (cfg.seatMint.equals(PublicKey.default)) return 0;
  if (held >= cfg.tier2Min) return cfg.tier2Bp;
  if (held >= cfg.tier1Min) return cfg.tier1Bp;
  return 0;
}

/** Whether a wallet holding `held` may be paid for `seatCount` seats, `frontCount` of them on the front bench. */
export function seated(cfg: Pick<ConfigAccount, 'seatUnit' | 'frontMin'>, seatCount: number, frontCount: number, held: bigint | null): boolean {
  if (held === null) return true;
  if (held < BigInt(seatCount) * cfg.seatUnit) return false;
  return frontCount === 0 || held >= cfg.frontMin;
}
