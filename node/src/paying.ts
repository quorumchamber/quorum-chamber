// `quorum ask --pay "why is the sky blue"`: one answer from the live model, bought with the USDC of a wallet on this computer.
// The floor answers first and seals the words; this signs the cent it asks for, in the same shape the page at /settle/ signs,
// and checks that the words that come back are the ones that were sealed. The floor pays the network's fee, so the wallet
// needs USDC and no SOL. Nine tenths of the cent go to the holders whose seats checked the answer, in that one transaction.
import { createHash } from 'node:crypto';
import { ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, type Keypair } from '@solana/web3.js';
import { CALLER } from './asking.ts';
import { ATA_PROGRAM, TOKEN_PROGRAM } from './chain/program.ts';
import { FLOOR_URL } from './seat/guest.ts';

const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const usdcOf = (owner: PublicKey, mint: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

/** The token program's TransferChecked (instruction 12) for a coin with six decimals, such as USDC. */
function transferChecked(from: PublicKey, mint: PublicKey, to: PublicKey, owner: PublicKey, amount: bigint) {
  const data = Buffer.alloc(10);
  data[0] = 12; data.writeBigUInt64LE(amount, 1); data[9] = 6;
  return new TransactionInstruction({ programId: TOKEN_PROGRAM, keys: [{ pubkey: from, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: to, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }], data });
}

/** More than this is never signed for from here, whatever the terms say: five cents. */
export const MOST_MICRO = 50_000n;

/** x402's "exact" terms with splits, as the floor's till writes them (src/real/till.ts, which stays out of the package). */
export type Terms = {
  scheme: 'exact'; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number;
  extra: { feePayer: string; memo: string; splits?: { payTo: string; amount: string; memo?: string }[]; recentBlockhash?: string };
};
export type Goes = { wallet: string; micro: string; calls_checked?: number };
export type Sealed = { accepts: [Terms]; quorum: { seal: string; tokens: number; seat_calls: number; seats: number; opens_for: string; goes_to: Goes[] } };
export type Opened = { choices: [{ message: { content: string } }]; quorum: { receipt: { transaction: string; seal: string; nonce: string; paid: Goes[] } } };

/** The payment for these terms, signed by the wallet: one transfer for each who is paid, and a memo that names the answer. */
export function paymentFor(t: Terms, wallet: Keypair): Uint8Array {
  const splits = t.extra.splits ?? [], all = BigInt(t.amount), rest = all - splits.reduce((n, s) => n + BigInt(s.amount), 0n);
  if (all > MOST_MICRO || rest <= 0n) throw new Error('the price is not what it should be, so nothing was signed');
  if (!t.extra.recentBlockhash) throw new Error('the terms carry no blockhash to sign against');
  const mint = new PublicKey(t.asset), me = wallet.publicKey, from = usdcOf(me, mint);
  const moves = [{ payTo: t.payTo, amount: rest }, ...splits.map((s) => ({ payTo: s.payTo, amount: BigInt(s.amount) }))]
    .map(({ payTo, amount }) => transferChecked(from, mint, usdcOf(new PublicKey(payTo), mint), me, amount));
  const tx = new VersionedTransaction(new TransactionMessage({
    payerKey: new PublicKey(t.extra.feePayer), recentBlockhash: t.extra.recentBlockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 + 10_000 * moves.length }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
      ...moves, new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(t.extra.memo) }),
    ],
  }).compileToV0Message());
  tx.sign([wallet]);
  return tx.serialize();
}

/** Whether these are the words that were sealed before anybody paid. */
export const unbroken = (o: Opened) => createHash('sha256').update(`${o.quorum.receipt.nonce}\n${o.choices[0].message.content}`).digest('hex') === o.quorum.receipt.seal;

const cents = (micro: string | number | bigint) => `${(Number(micro) / 1e4).toFixed(2)}¢`;
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-6)}`;
const why = async (r: Response) => { const b = await r.json().catch(() => null) as { error?: string | { message?: string } } | null; const e = typeof b?.error === 'string' ? b.error : b?.error?.message; return e ? `: ${e}` : ''; };

/** Asks, pays and prints. `say` gets every line, so a test can read them. */
export async function askPaid(question: string, wallet: Keypair, say: (line: string) => void = (l) => console.log(l), floor = FLOOR_URL): Promise<Opened> {
  const door = `${floor}/pay/v1/chat/completions`, headers = { 'content-type': 'application/json', 'user-agent': CALLER };
  const first = await fetch(door, { method: 'POST', headers, body: JSON.stringify({ messages: [{ role: 'user', content: question }] }) });
  if (first.status === 404) throw new Error(`the paid door is not open on this floor right now${await why(first)}`);
  if (first.status !== 402) throw new Error(`the floor answered ${first.status}${await why(first)}`);
  const sealed = await first.json() as Sealed, t = sealed.accepts[0], q = sealed.quorum;
  say(`Answered and sealed: ${q.tokens} tokens, ${q.seat_calls.toLocaleString('en-US')} calls to ${q.seats.toLocaleString('en-US')} seats.`);
  say(`Seal ${q.seal}`);
  for (const g of q.goes_to) say(`  ${cents(g.micro)} to ${g.calls_checked === undefined ? 'Quorum' : `${short(g.wallet)}, a holder who checked ${g.calls_checked} calls`}`);
  say(`Paying ${cents(t.amount)} from ${short(wallet.publicKey.toBase58())}.`);
  const sent = Buffer.from(JSON.stringify({ x402Version: 2, accepted: t, payload: { transaction: Buffer.from(paymentFor(t, wallet)).toString('base64') } })).toString('base64');
  const second = await fetch(door, { method: 'POST', headers: { ...headers, 'payment-signature': sent }, body: '{}' });
  if (second.status !== 200) throw new Error(`the payment was not taken${await why(second)}`);
  const got = await second.json() as Opened;
  say('');
  say(got.choices[0].message.content.trim());
  say('');
  say(`Settled on Solana: ${got.quorum.receipt.transaction}`);
  say(unbroken(got) ? 'These are the words that were sealed before you paid.' : 'These words do not match the seal. Keep the transaction and tell us.');
  return got;
}
