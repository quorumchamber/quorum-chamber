// The voucher is the only thing that moves money out of a tab: 120 bytes the user's session key signs, naming the tab,
// the node it pays and the running total for that node. program/programs/quorum/src/voucher.rs rebuilds the same bytes
// and checks them against the runtime's ed25519 check.
import { createHash } from 'node:crypto';
import { Ed25519Program, PublicKey, TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { ed25519Verify, type Sign } from '../keys.ts';
import { ins } from './program.ts';

export const VOUCHER_PREFIX = Buffer.from('quorum/voucher/1');
export const VOUCHER_LEN = 120;

export type Voucher = { cumulative: bigint; usageHash: Buffer; signature: Buffer };

export function voucherMessage(tab: PublicKey, node: PublicKey, cumulative: bigint, usageHash: Uint8Array): Buffer {
  if (usageHash.length !== 32) throw new Error('usage hash must be 32 bytes');
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(cumulative);
  return Buffer.concat([VOUCHER_PREFIX, tab.toBuffer(), node.toBuffer(), amount, Buffer.from(usageHash)]);
}

/** What the user commits to with each voucher: this node has answered `calls` expert calls on this tab. */
export function usageHash(tab: PublicKey, node: PublicKey, calls: bigint): Buffer {
  const n = Buffer.alloc(8);
  n.writeBigUInt64LE(calls);
  return createHash('sha256').update('quorum/usage/1').update(tab.toBuffer()).update(node.toBuffer()).update(n).digest();
}

export function signVoucher(sign: Sign, tab: PublicKey, node: PublicKey, cumulative: bigint, usage: Uint8Array): Voucher {
  return { cumulative, usageHash: Buffer.from(usage), signature: Buffer.from(sign(voucherMessage(tab, node, cumulative, usage))) };
}

export function verifyVoucher(sessionKey: PublicKey, tab: PublicKey, node: PublicKey, v: Voucher): boolean {
  return ed25519Verify(sessionKey.toBytes(), voucherMessage(tab, node, v.cumulative, v.usageHash), v.signature);
}

export function encodeVoucher(v: Voucher): string {
  return `${v.cumulative}.${v.usageHash.toString('hex')}.${bs58.encode(v.signature)}`;
}

export function decodeVoucher(s: string): Voucher {
  const [amount, hash, sig] = s.split('.');
  if (!amount || !/^\d{1,20}$/.test(amount) || !hash || !/^[0-9a-f]{64}$/.test(hash) || !sig) throw new Error('malformed voucher');
  const signature = Buffer.from(bs58.decode(sig));
  if (signature.length !== 64) throw new Error('malformed voucher signature');
  return { cumulative: BigInt(amount), usageHash: Buffer.from(hash, 'hex'), signature };
}

/** The pair a redeem transaction needs: the runtime's signature check, then the program call that relies on it. */
export function redeemInstructions(o: {
  caller: PublicKey; modelId: number; nodeAuthority: PublicKey; node: PublicKey; tab: PublicKey; mint: PublicKey; sessionKey: PublicKey;
  holderTokens?: PublicKey; voucher: Voucher; programId?: PublicKey;
}): TransactionInstruction[] {
  const message = voucherMessage(o.tab, o.node, o.voucher.cumulative, o.voucher.usageHash);
  const check = Ed25519Program.createInstructionWithPublicKey({ publicKey: o.sessionKey.toBytes(), message, signature: o.voucher.signature });
  return [check, ins.redeem({ caller: o.caller, modelId: o.modelId, nodeAuthority: o.nodeAuthority, tab: o.tab, sessionKey: o.sessionKey, mint: o.mint, holderTokens: o.holderTokens, cumulative: o.voucher.cumulative, usageHash: o.voucher.usageHash }, o.programId)];
}
