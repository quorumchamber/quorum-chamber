// Every transaction leaves from here: built fresh for each try, so a blockhash that a load-balanced RPC had not seen yet
// costs a retry and not an error.
import { sendAndConfirmTransaction, Transaction, type Connection, type Signer, type TransactionInstruction } from '@solana/web3.js';

const TRANSIENT = /blockhash not found|block height exceeded|node is behind|429|too many requests/i;

export const isTransient = (err: unknown) => TRANSIENT.test((err as Error)?.message ?? String(err));

export async function sendIxs(conn: Connection, ixs: TransactionInstruction[], signers: Signer[], tries = 4): Promise<string> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: 'confirmed' });
    } catch (err) {
      last = err;
      if (!isTransient(err) || i === tries - 1) throw err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw last;
}

/** The program's error name from a failed transaction, if it has one. */
export function programError(err: unknown): string {
  const logs: string[] = (err as { logs?: string[]; transactionLogs?: string[] })?.logs ?? (err as { transactionLogs?: string[] })?.transactionLogs ?? [];
  const text = [String((err as Error)?.message ?? err), ...logs].join('\n');
  return /Error Code: (\w+)/.exec(text)?.[1] ?? /custom program error: (0x[0-9a-f]+)/i.exec(text)?.[1] ?? text.split('\n')[0];
}
