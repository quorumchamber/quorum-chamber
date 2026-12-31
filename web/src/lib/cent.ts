// Buying one answer from the live model (node/src/real/till.ts). It answers first and seals what it said; a cent of USDC on
// Solana opens it, and most of that cent goes to the wallets that checked the answer, in the same transaction. The till pays
// the network's fee, so a wallet needs USDC and no SOL.
import { b58decode } from './b58.ts';
import { accounts, ATA_PROGRAM, programAddress, text, TOKEN_PROGRAM, view } from './chain.ts';
import { FLOOR, told } from './floor.ts';
import { unsigned, type Ix } from './tx.ts';

export type Split = { payTo: string; amount: string };
export type Terms = { scheme: 'exact'; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number; extra: { feePayer: string; memo: string; splits?: Split[]; recentBlockhash: string } };
export type Goes = { wallet: string; micro: string; calls_checked?: number };
export type Sealed = { accepts: [Terms]; quorum: { seal: string; tokens: number; seat_calls: number; seats: number; opens_for: string; goes_to: Goes[] } };
export type Opened = { choices: [{ message: { content: string } }]; quorum: { receipt: { transaction: string; seal: string; nonce: string; paid: Goes[] } } };
export type Sold = { answers: number; micro: string; toSeatsMicro: string; priceMicro: string; last: { transaction: string; at: string; micro: string; tokens: number; calls: number; paid: { wallet: string; micro: string }[]; payer?: string; ours?: true }[] };

export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', BUDGET = 'ComputeBudget111111111111111111111111111111';
/** More than this is never signed for from here, whatever the terms say. */
export const MOST_MICRO = 50_000n;

export type Watching = {
  queue?: (d: { position: number }) => void;
  prefill?: (d: { heat: number[] }) => void;
  /** The experts called for a word, a list for each layer. */
  token?: (d: { i: number; e: number[][] }) => void;
  sealed?: (d: Sealed) => void;
  error?: (d: { message: string }) => void;
};
/** Asks, and shows the seats at work. The words stay with the floor. */
export const watch = (question: string, on: Watching, signal?: AbortSignal) => told('watch', { messages: [{ role: 'user', content: question }], max_tokens: 120 }, on, signal);

const usdcOf = (owner: string, mint: string) => programAddress([b58decode(owner), b58decode(TOKEN_PROGRAM), b58decode(mint)], b58decode(ATA_PROGRAM));

/** USDC on mainnet. A practice chain has a mint of its own, and the public RPC this page reads can't see it. */
export const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** The USDC a wallet holds, in millionths: none without a token account, null when the chain can't be read from here. */
export async function usdcHeld(wallet: string, mint: string, signal?: AbortSignal): Promise<bigint | null> {
  if (mint !== MAINNET_USDC) return null;
  try {
    const [a] = await accounts([await usdcOf(wallet, mint)], signal);
    if (!a) return 0n;
    return a.data.length >= 72 ? new DataView(a.data.buffer, a.data.byteOffset + 64, 8).getBigUint64(0, true) : null;
  } catch { return null; }
}

/** What to do when the wallet has no USDC: a cent of it opens the answer, and the fee is ours. */
export const NO_USDC = 'This wallet has no USDC yet. Swap a little SOL for USDC in the wallet, a few cents is plenty, then press Pay again. Nothing was paid.';

/** The payment as a wallet is asked to sign it: one transfer for each who is paid, and a memo that names the answer. */
export async function payment(t: Terms, wallet: string): Promise<Uint8Array> {
  const splits = t.extra.splits ?? [], all = BigInt(t.amount), rest = all - splits.reduce((n, s) => n + BigInt(s.amount), 0n);
  if (all > MOST_MICRO || rest <= 0n) throw new Error('The price is not what it should be, so nothing was signed.');
  const token = b58decode(TOKEN_PROGRAM), mint = b58decode(t.asset), me = b58decode(wallet), from = await usdcOf(wallet, t.asset);
  const small = (kind: number, size: 5 | 9, v: number): Ix => { const d = new Uint8Array(size); d[0] = kind; if (size === 5) view(d).setUint32(1, v, true); else view(d).setBigUint64(1, BigInt(v), true); return { program: b58decode(BUDGET), metas: [], data: d }; };
  const moves = await Promise.all([{ payTo: t.payTo, amount: rest }, ...splits.map((s) => ({ payTo: s.payTo, amount: BigInt(s.amount) }))].map(async ({ payTo, amount }): Promise<Ix> => {
    const data = new Uint8Array(10);
    data[0] = 12; data[9] = 6;
    view(data).setBigUint64(1, amount, true);
    return { program: token, metas: [{ key: from, writable: true }, { key: mint }, { key: await usdcOf(payTo, t.asset), writable: true }, { key: me, signer: true }], data };
  }));
  return unsigned(me, [small(2, 5, 60_000 + 10_000 * moves.length), small(3, 9, 10_000), ...moves, { program: b58decode(MEMO), metas: [], data: text(t.extra.memo) }], t.extra.recentBlockhash, b58decode(t.extra.feePayer));
}

const base64 = (b: Uint8Array) => btoa(Array.from(b, (c) => String.fromCharCode(c)).join(''));

/** The same answer with a blockhash of this minute. */
export async function fresh(seal: string): Promise<Sealed> {
  const r = await fetch(`${FLOOR}/pay/a/${seal}`);
  if (r.status !== 402) throw new Error('This answer waited too long and was let go. Ask again, it costs nothing until you open it.');
  return r.json();
}

/** Hands the signed payment over and gets the words. */
export async function open(t: Terms, signed: Uint8Array): Promise<Opened> {
  const sent = base64(text(JSON.stringify({ x402Version: 2, accepted: t, payload: { transaction: base64(signed) } })));
  const r = await fetch(`${FLOOR}/pay/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': sent }, body: '{}' });
  const got = await r.json().catch(() => null) as (Opened & { error?: string }) | null;
  if (r.ok && got) return got;
  const why = typeof got?.error === 'string' ? got.error : '';
  throw new Error(why ? `${why[0].toUpperCase()}${why.slice(1)}.` : 'The payment didn’t go through, and nothing was taken.');
}

/** Whether these are the words that were sealed before anybody paid. */
export async function unbroken(o: Opened): Promise<boolean> {
  const { nonce, seal } = o.quorum.receipt, h = new Uint8Array(await crypto.subtle.digest('SHA-256', text(`${nonce}\n${o.choices[0].message.content}`) as BufferSource));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('') === seal;
}

/** Letters of the question that go into a post; the rest becomes an ellipsis. */
const POSTED = 80;

/** A post on X about an answer someone just paid for: the question, and what happened to the cent. The link is the page. */
export function postOfPaid(asked: string, holders: number, link = 'https://quorumchamber.com/settle/'): string {
  const cut = asked.length <= POSTED ? asked : `${asked.slice(0, POSTED).replace(/\s+\S*$/, '')}…`;
  const split = holders ? `${holders === 1 ? 'The holder' : `The ${holders} holders`} who checked it got 90%` : 'Settled';
  const text = `Paid 1¢ for an answer from @quorumchamber:\n\n“${cut}”\n\nSealed before I paid. ${split} in one Solana transaction.`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`;
}

/** Parts of a cent, as people read them: 0.54¢, or 0.675¢ where the sums need a third figure. */
export const cents = (micro: string | number, figures: 2 | 3 = 2) => `${(Number(micro) / 1e4).toFixed(figures)}¢`;
