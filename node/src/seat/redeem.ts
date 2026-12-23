// Turning vouchers into money: for every tab that owes this seat more than it has paid, one transaction moves the
// difference from the tab's vault to the seat wallet's own token account. The first payment from a tab opens a slip, an
// account that holds about 0.002 SOL; once the tab is gone the slip is closed and that SOL goes to the wallet.
import { PublicKey, type Connection, type Keypair } from '@solana/web3.js';
import { redeemInstructions } from '../chain/voucher.ts';
import { ins, pda, programId } from '../chain/program.ts';
import type { ChainReader } from '../chain/reader.ts';
import { programError, sendIxs } from '../chain/send.ts';
import type { TabLedger } from './server.ts';

/** `paid` is what this transaction moved, read back from the slip: a tab pays at most what is left of its deposit. */
export type RedeemResult = { tab: string; cumulative: bigint; paid: bigint; ok: boolean; signature?: string; error?: string; /** The tab is gone, and its slip was closed. */ closed?: true };

export async function redeemAll(o: {
  conn: Connection; reader: ChainReader; caller: Keypair; modelId: number; authority: PublicKey; ledgers: Map<string, TabLedger>; minMicro?: bigint; pid?: PublicKey;
  /** Called for a tab that is over, once nothing of it is left. */
  over?: (tab: string) => void; send?: typeof sendIxs;
}): Promise<RedeemResult[]> {
  const pid = o.pid ?? programId(), send = o.send ?? sendIxs;
  if (![...o.ledgers.values()].some((l) => l.best)) return [];
  const cfg = await o.reader.config();
  const node = pda.node(pda.model(o.modelId, pid), o.authority, pid);
  const holder = cfg.seatMint.equals(PublicKey.default) ? undefined : await o.reader.ata(o.authority, cfg.seatMint);
  const out: RedeemResult[] = [];
  for (const [tabKey, l] of o.ledgers) {
    if (!l.best) continue;
    const tab = new PublicKey(tabKey);
    o.reader.forget(`tab:${tabKey}`);
    const t = await o.reader.tab(tab);
    o.reader.forget(`slip:${tabKey}`);
    const slip = await o.reader.slip(tab, node, l.sessionKey);
    if (!t && slip) {
      try {
        const signature = await send(o.conn, [ins.closeSlip(o.caller.publicKey, o.modelId, o.authority, tab, l.sessionKey, pid)], [o.caller]);
        out.push({ tab: tabKey, cumulative: slip.redeemed, paid: 0n, ok: true, signature, closed: true });
        o.over?.(tabKey);
      } catch (err) {
        out.push({ tab: tabKey, cumulative: slip.redeemed, paid: 0n, ok: false, error: programError(err) });
      }
    }
    if (!t || !t.sessionKey.equals(l.sessionKey)) continue;
    const floor = t.closingAt !== 0n ? 0n : o.minMicro ?? 0n;
    // Calls keep arriving while the transaction is in flight, so hold on to the voucher that was actually sent.
    const voucher = l.best;
    const before = slip?.redeemed ?? 0n;
    const owed = voucher.cumulative - before, left = t.deposit - t.paid;
    const due = owed < left ? owed : left;
    if (due <= floor) continue;
    try {
      const ixs = redeemInstructions({ caller: o.caller.publicKey, modelId: o.modelId, nodeAuthority: o.authority, node, tab, mint: t.mint, sessionKey: t.sessionKey, holderTokens: holder, voucher, programId: pid });
      const signature = await send(o.conn, ixs, [o.caller]);
      o.reader.forget(`tab:${tabKey}`);
      o.reader.forget(`slip:${tabKey}`);
      const after = await o.reader.slip(tab, node, t.sessionKey).catch(() => null);
      out.push({ tab: tabKey, cumulative: voucher.cumulative, paid: after && after.redeemed > before ? after.redeemed - before : due, ok: true, signature });
    } catch (err) {
      out.push({ tab: tabKey, cumulative: voucher.cumulative, paid: 0n, ok: false, error: programError(err) });
    }
  }
  return out;
}
