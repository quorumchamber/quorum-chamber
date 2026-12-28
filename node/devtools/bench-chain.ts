// A validator of our own (127.0.0.1) with the bench program of onchain/ on it: what onchain.ts and referee.ts run on.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, Transaction, TransactionInstruction, type Signer } from '@solana/web3.js';

const here = dirname(fileURLToPath(import.meta.url)), RPC = 'http://127.0.0.1:28799';
/** Compute units one transaction may use. */
export const MOST = 1_400_000;
/** What bytes fit in a transaction beside its signature and accounts. */
export const PIECE = 960;
export const spans = (all: number, at: number) => Array.from({ length: Math.ceil(all / at) }, (_, i) => [i * at, Math.min(at, all - i * at)] as const);

/** Starts it with these bytes already in read-only accounts. It stops with the process. */
export async function benchChain(data: Uint8Array[] = [], file = 'deploy') {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-onchain-')), program = Keypair.generate().publicKey, payer = Keypair.generate();
  const held = data.map(() => Keypair.generate().publicKey), extra = data.flatMap((bytes, i) => {
    const file = join(dir, `held-${i}.json`);
    writeFileSync(file, JSON.stringify({ pubkey: held[i].toBase58(), account: { lamports: 1_000 * LAMPORTS_PER_SOL, data: [Buffer.from(bytes).toString('base64'), 'base64'], owner: program.toBase58(), executable: false, rentEpoch: 0, space: bytes.length } }));
    return ['--account', held[i].toBase58(), file];
  });
  const validator = spawn(join(homedir(), '.local/share/solana/install/active_release/bin/solana-test-validator'), ['--reset', '--quiet', '--ledger', join(dir, 'ledger'), '--bind-address', '127.0.0.1',
    '--rpc-port', '28799', '--faucet-port', '28797', '--gossip-port', '28790', '--dynamic-port-range', '28760-28789', '--bpf-program', program.toBase58(), join(here, `../../onchain/target/${file}/quorum_expert.so`), ...extra], { stdio: 'ignore' });
  process.on('exit', () => { validator.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true }); });
  const conn = new Connection(RPC, 'confirmed');
  for (let i = 0; ; i++) {
    try { await conn.getLatestBlockhash(); break; } catch { if (i > 120) throw new Error('the validator did not start'); await new Promise((r) => setTimeout(r, 500)); }
  }
  await conn.confirmTransaction(await conn.requestAirdrop(payer.publicKey, 1_000 * LAMPORTS_PER_SOL), 'confirmed');

  const each: number[] = [], slots: number[] = [], used = () => each.reduce((a, n) => a + n, 0);
  const tx = async (i: TransactionInstruction | TransactionInstruction[], signers: Signer[]) => {
    const t = new Transaction({ feePayer: payer.publicKey, ...(await conn.getLatestBlockhash()) }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: MOST }), ...[i].flat());
    t.sign(payer, ...signers);
    return t;
  };
  /** Transactions that may land in any order, all of them before this returns. What they used together. */
  const send = async (ixs: (TransactionInstruction | TransactionInstruction[])[], signers: Signer[] = []) => {
    const before = used(), sigs = await Promise.all(ixs.map(async (i) => conn.sendRawTransaction((await tx(i, signers)).serialize(), { skipPreflight: true })));
    for (let i = 0; ; i++) {
      const now = (await conn.getSignatureStatuses(sigs)).value;
      if (now.every((s) => s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized')) break;
      if (i > 600) throw new Error(`${now.filter((s) => !s).length} transactions never landed`);
      await new Promise((r) => setTimeout(r, 100));
    }
    for (const s of sigs) {
      const got = await conn.getTransaction(s, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
      if (got?.meta?.err) throw new Error(`${JSON.stringify(got.meta.err)}\n${got.meta.logMessages?.join('\n')}`);
      each.push(got!.meta!.computeUnitsConsumed!);
      slots.push(got!.slot);
    }
    return used() - before;
  };
  /** What an instruction would use, without sending it; or the program's error number. */
  const attempt = async (i: TransactionInstruction | TransactionInstruction[], signers: Signer[] = []): Promise<{ units: number; error: number | null }> => {
    const { value } = await conn.simulateTransaction(await tx(i, signers)), e = value.err as { InstructionError?: [number, { Custom?: number }] } | null;
    if (e && e.InstructionError?.[1]?.Custom === undefined) throw new Error(`${JSON.stringify(e)}\n${value.logs?.join('\n')}`);
    return { units: value.unitsConsumed!, error: e ? e.InstructionError![1].Custom! : null };
  };
  const cost = async (i: TransactionInstruction) => {
    const { units, error } = await attempt(i);
    if (error !== null) throw new Error(`the program said no: ${error}`);
    return units;
  };
  return { conn, payer, program, held, send, attempt, cost, each, slots, used, forget: () => { each.length = slots.length = 0; } };
}
