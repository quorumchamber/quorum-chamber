// A cent for an answer, over x402 on Solana. The model answers first and the answer is sealed: whoever asked gets its hash,
// which goes into the payment, and the words once the payment is on chain. Nobody pays for an answer that never came, and an
// answer can't be changed after it is paid for. Nine tenths of the cent go straight to the wallets whose seats looked at the
// answer again, in the same transaction. The scheme is x402's "exact" with splits, so any x402 client that knows Solana can pay.
import { createHash, randomBytes } from 'node:crypto';
import { ComputeBudgetProgram, PublicKey, VersionedTransaction, type Connection, type Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { ed25519Verify, signer } from '../keys.ts';
import { ATA_PROGRAM, TOKEN_PROGRAM } from '../chain/program.ts';
import { maskRpc } from '../chain/reader.ts';

export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
/** Wallets such as Phantom add checks of their own from this program. Its first two instructions write, the others only look. */
export const LIGHTHOUSE = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
export const MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
/** The part of the price that goes to the seats, in hundredths, and the most wallets one payment reaches. */
export const TO_SEATS = 90, MOST_WALLETS = 8;
const MOST_UNITS = 400_000n;
/** What the till spends at most to put one payment on chain, on top of the two signatures. */
const MOST_PRIORITY = 20_000n;
/** An answer waits this long for its cent, and this long after it for somebody whose line dropped. */
const WAITS_MS = 10 * 60_000, MOST_HELD = 300;
const HASH_MS = 8_000, ARRIVES_MS = 120_000;

export type Split = { payTo: string; amount: string; memo?: string };
export type Terms = {
  scheme: 'exact'; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number;
  extra: { feePayer: string; memo: string; splits?: Split[]; recentBlockhash?: string };
};
/** Why a payment was not taken. The first word is one x402 clients know. */
export class Unpaid extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export const usdcOf = (owner: PublicKey, mint: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

/** Nine tenths of the price, by how many calls of the answer each wallet looked at. */
export function shareOut(price: bigint, looked: Iterable<[string, number]>, not: string[] = []): Split[] {
  const top = [...looked].filter(([w, n]) => n > 0 && !not.includes(w)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MOST_WALLETS);
  const all = top.reduce((n, [, calls]) => n + BigInt(calls), 0n), pot = (price * BigInt(TO_SEATS)) / 100n;
  return top.map(([payTo, calls]) => ({ payTo, amount: ((pot * BigInt(calls)) / all).toString() })).filter((s) => s.amount !== '0');
}

/**
 * Whether signing this as the one who pays the network's fee costs that fee and nothing else, and whether it pays what was
 * asked, to whom it was asked. Everything the till does not know is refused: it signs only what it could have written itself.
 */
export function checkPayment(bytes: Uint8Array, t: Terms): { tx: VersionedTransaction; payer: PublicKey } {
  const no = (code: string, why: string): never => { throw new Unpaid(code, why); };
  if (bytes.length > 1232) no('invalid_exact_svm_payload_transaction', 'that is more than a Solana transaction holds');
  let tx!: VersionedTransaction;
  try { tx = VersionedTransaction.deserialize(bytes); } catch { no('invalid_exact_svm_payload_transaction', 'that is not a Solana transaction'); }
  const m = tx.message, keys = m.staticAccountKeys, us = new PublicKey(t.extra.feePayer), mint = new PublicKey(t.asset);
  if (m.addressTableLookups.length) no('invalid_exact_svm_payload_transaction', 'the payment names its accounts in a table; it has to list them');
  if (m.header.numRequiredSignatures !== 2 || !keys[0].equals(us) || keys[1].equals(us)) no('invalid_exact_svm_payload_transaction_fee_payer', 'the payment has two signers: the till, for the fee, and whoever pays');
  const payer = keys[1];
  if (!ed25519Verify(payer.toBytes(), m.serialize(), tx.signatures[1])) no('invalid_exact_svm_payload_signature', 'the payer has not signed this');
  let units: bigint | null = null, price = 0n, stage = 0;
  const seen = new Set<string>(), paid: { to: PublicKey; amount: bigint }[] = [], memos: string[] = [];
  const after = (at: number, what: string) => { if (stage > at) no('invalid_exact_svm_payload_unknown_instruction', `${what} comes too late in the payment`); stage = at; };
  for (const ix of m.compiledInstructions) {
    const program = keys[ix.programIdIndex], accounts = ix.accountKeyIndexes.map((i) => keys[i]), d = Buffer.from(ix.data);
    if (!program || accounts.some((a) => !a) || program.equals(us) || accounts.some((a) => a.equals(us))) no('invalid_exact_svm_payload_transaction_fee_payer_included_in_instruction_accounts', 'the till pays the fee and takes no other part');
    if (program.equals(ComputeBudgetProgram.programId)) {
      after(0, 'the compute budget');
      const kind = d[0] === 2 && d.length === 5 ? 'limit' : d[0] === 3 && d.length === 9 ? 'price' : no('invalid_exact_svm_payload_unknown_instruction', 'only a compute limit and a compute price are known here');
      if (seen.has(kind)) no('invalid_exact_svm_payload_unknown_instruction', `the compute ${kind} is there twice`);
      seen.add(kind);
      if (kind === 'limit') units = BigInt(d.readUInt32LE(1)); else price = d.readBigUInt64LE(1);
    } else if (program.equals(TOKEN_PROGRAM)) {
      after(1, 'a transfer');
      if (d.length !== 10 || d[0] !== 12 || d[9] !== 6 || accounts.length !== 4) no('invalid_exact_svm_payload_no_transfer_instruction', 'a transfer here is TransferChecked, of USDC');
      const [, of, to, authority] = accounts;
      if (!of.equals(mint)) no('invalid_exact_svm_payload_mint_mismatch', 'the till takes USDC');
      if (!authority.equals(payer)) no('invalid_exact_svm_payload_split_authority_mismatch', 'whoever signs is the one who pays');
      paid.push({ to, amount: d.readBigUInt64LE(1) });
    } else if (program.equals(MEMO_PROGRAM)) {
      after(2, 'the memo');
      if (accounts.some((a) => !a.equals(payer))) no('invalid_exact_svm_payload_memo', 'only the payer can stand under the memo');
      memos.push(d.toString('utf8'));
    } else if (!(program.equals(LIGHTHOUSE) && d[0] >= 2 && d[0] <= 17)) no('invalid_exact_svm_payload_unknown_instruction', `the till does not know ${program.toBase58()}`);
  }
  // Without a limit of its own a transaction may use 1.4 million units.
  if ((units ?? 0n) > MOST_UNITS || ((units ?? 1_400_000n) * price) / 1_000_000n > MOST_PRIORITY) no('invalid_exact_svm_payload_transaction_instructions_compute_price_instruction_too_high', 'the payment asks for a higher network fee than the till covers');
  if (memos.length !== 1 || memos[0] !== t.extra.memo) no('invalid_exact_svm_payload_memo', 'the memo names another answer, or none');
  const splits = t.extra.splits ?? [], rest = BigInt(t.amount) - splits.reduce((n, s) => n + BigInt(s.amount), 0n);
  const legs = [{ payTo: t.payTo, amount: rest }, ...splits.map((s) => ({ payTo: s.payTo, amount: BigInt(s.amount) }))];
  if (paid.length !== legs.length) no('split_leg_unmatched', `this answer is paid with ${legs.length} transfer${legs.length > 1 ? 's' : ''}, and there ${paid.length === 1 ? 'is' : 'are'} ${paid.length}`);
  legs.forEach((leg, i) => {
    if (!paid[i].to.equals(usdcOf(new PublicKey(leg.payTo), mint))) no('invalid_exact_svm_payload_recipient_mismatch', `transfer ${i + 1} goes to somebody else`);
    if (i === 0 ? paid[i].amount < leg.amount : paid[i].amount !== leg.amount) no('invalid_exact_svm_payload_amount', `transfer ${i + 1} is ${paid[i].amount} and has to be ${leg.amount}`);
  });
  return { tx, payer };
}

/** An answer as the model gave it, before anybody paid. */
export type Sealed = {
  words: string; tokens: number; calls: number; seats: number;
  /** Wallet and how many calls of this answer its seats gave the same bytes for. */
  looked: Iterable<[string, number]>;
  /** What the buyer gets, with the receipt put in. */
  body: Record<string, unknown>;
};
type Held = { seal: string; nonce: string; at: number; answer: Sealed; splits: Split[]; checks: Record<string, number>; going?: Promise<Paid>; paid?: Paid; /** Sent and not seen on chain yet. It can still arrive while its blockhash lives. */ sent?: { id: string; payer: string; at: number } };
export type Paid = { transaction: string; payer: string; micro: string; at: string };
export type TillOptions = {
  conn: Pick<Connection, 'getLatestBlockhash' | 'sendRawTransaction' | 'getSignatureStatuses' | 'getMultipleAccountsInfo'>;
  /** Pays the network's fee and nothing else. */
  key: Keypair;
  /** Whose USDC account the rest of the price goes to. */
  payTo: PublicKey;
  usdc: PublicKey;
  priceMicro: bigint;
  /** The model on chain, which the memo names. */
  model: number;
  /** Where the answer is sold, as the asker sees it. */
  url: string;
  network?: string;
  before?: TillCount;
  /** Quorum's own wallets: an answer one of them buys is marked as ours, so nobody reads our own purchases as somebody else's. */
  ours?: readonly string[];
  now?: () => number;
};
export type TillCount = { answers: number; micro: string; toSeatsMicro: string; last: Receipt[] };
export type Receipt = { transaction: string; at: string; micro: string; tokens: number; calls: number; paid: { wallet: string; micro: string }[]; payer?: string; ours?: true };

/** Wallets Quorum itself pays from: the dev wallets, the house wallet that pays for seat calls, and the one our checks ask with. */
export const OUR_WALLETS: readonly string[] = ['EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6', 'GZiVuyPtHvsVq5wy3FjmVE9QQyMryX8svwPHnM7wrVSw', '2YgpMk93wHXpBtfB1dudq1iQ8DcUkfqMCTkQ88vqfWGc', 'aSPk8SScXyGJ7kmned6u2QTSJdfq8y45frY64wFK8xB'];

export const sealOf = (nonce: string, words: string) => createHash('sha256').update(`${nonce}\n${words}`).digest('hex');
const ABOUT = 'One answer from a model whose experts sit on many machines. It is made before you pay, and most of what you pay goes to the seats that checked it.';
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');

export class Till {
  private readonly held = new Map<string, Held>();
  private readonly pays: (m: Uint8Array) => Uint8Array;
  private hash: { at: number; is: Promise<string> } | null = null;
  /** Wallets that can be paid: they have a USDC account. Asked again now and then for those that did not. */
  private readonly open = new Map<string, number>();
  readonly count: TillCount;

  constructor(readonly o: TillOptions) {
    this.pays = signer(o.key.secretKey);
    this.count = o.before ? structuredClone(o.before) : { answers: 0, micro: '0', toSeatsMicro: '0', last: [] };
  }

  private now = () => (this.o.now ?? Date.now)();

  private async recent(): Promise<string> {
    if (!this.hash || this.now() - this.hash.at > HASH_MS) {
      const mine = { at: this.now(), is: this.o.conn.getLatestBlockhash('confirmed').then((b) => b.blockhash) };
      this.hash = mine;
      mine.is.catch(() => { if (this.hash === mine) this.hash = null; });
    }
    return this.hash.is;
  }

  /** The wallets that have somewhere to put USDC. */
  private async payable(wallets: string[]): Promise<Set<string>> {
    const ask = wallets.filter((w) => (this.open.get(w) ?? -Infinity) < this.now());
    if (ask.length) {
      const got = await this.o.conn.getMultipleAccountsInfo(ask.map((w) => usdcOf(new PublicKey(w), this.o.usdc)), 'confirmed');
      ask.forEach((w, i) => { if (got[i]?.owner.equals(TOKEN_PROGRAM)) this.open.set(w, this.now() + 3_600_000); else this.open.delete(w); });
    }
    return new Set(wallets.filter((w) => this.open.has(w)));
  }

  private sweep() {
    for (const [k, h] of this.held) if (this.now() - h.at > WAITS_MS && !h.going) this.held.delete(k);
    for (const [k, h] of this.held) { if (this.held.size < MOST_HELD) break; if (!h.going && !h.paid) this.held.delete(k); }
  }

  /** Seals an answer and gives back its seal. */
  async keep(answer: Sealed): Promise<string> {
    this.sweep();
    const nonce = randomBytes(16).toString('hex'), seal = sealOf(nonce, answer.words), checks = Object.fromEntries(answer.looked), can = await this.payable(Object.keys(checks)).catch(() => new Set<string>());
    const splits = shareOut(this.o.priceMicro, Object.entries(checks).filter(([w]) => can.has(w)), [this.o.payTo.toBase58(), this.o.key.publicKey.toBase58()]);
    this.held.set(seal, { seal, nonce, at: this.now(), answer, splits, checks });
    return seal;
  }

  memo = (seal: string) => `quorum/${this.o.model}/${seal}`;
  has = (seal: string) => this.held.has(seal);

  async terms(seal: string): Promise<Terms> {
    const { o } = this, h = this.held.get(seal);
    if (!h) throw new Unpaid('invalid_payment_requirements', 'nobody is holding that answer any more; ask again');
    return {
      scheme: 'exact', network: o.network ?? MAINNET, amount: o.priceMicro.toString(), asset: o.usdc.toBase58(), payTo: o.payTo.toBase58(), maxTimeoutSeconds: 60,
      extra: { feePayer: o.key.publicKey.toBase58(), memo: this.memo(seal), ...(h.splits.length ? { splits: h.splits.map((s) => ({ ...s, memo: `${h.checks[s.payTo]} calls checked` })) } : {}), recentBlockhash: await this.recent() },
    };
  }

  /** What an unpaid request is answered with: the header x402 clients read, and the same for people. */
  async ask(seal: string, error = 'the answer is ready and sealed; it opens for a cent'): Promise<{ header: string; body: object }> {
    const terms = await this.terms(seal), h = this.held.get(seal)!, { tokens, calls, seats } = h.answer;
    const required = { x402Version: 2, error, resource: { url: this.o.url, description: ABOUT, mimeType: 'application/json' }, accepts: [terms] };
    return { header: b64(required), body: { ...required, quorum: { seal, tokens, seat_calls: calls, seats, opens_for: `$${(Number(this.o.priceMicro) / 1e6).toFixed(2)}`, goes_to: this.legs(h) } } };
  }

  /** The terms without an answer, for whoever only wants to know what one costs. A payment is always for one that exists. */
  sample(error = 'POST a chat request; the answer is made first and comes back sealed, with terms of its own'): { header: string; body: object } {
    const { o } = this, terms: Terms = { scheme: 'exact', network: o.network ?? MAINNET, amount: o.priceMicro.toString(), asset: o.usdc.toBase58(), payTo: o.payTo.toBase58(), maxTimeoutSeconds: 60, extra: { feePayer: o.key.publicKey.toBase58(), memo: `quorum/${o.model}/no-answer-yet` } };
    const required = { x402Version: 2, error, resource: { url: o.url, description: ABOUT, mimeType: 'application/json' }, accepts: [terms] };
    return { header: b64(required), body: required };
  }

  private legs(h: Held) {
    const rest = this.o.priceMicro - h.splits.reduce((n, s) => n + BigInt(s.amount), 0n);
    return [...h.splits.map((s) => ({ wallet: s.payTo, micro: s.amount, calls_checked: h.checks[s.payTo] })), { wallet: this.o.payTo.toBase58(), micro: rest.toString() }];
  }

  /** The answer a payment is for, from its header. */
  read(header: string): { seal: string; bytes: Uint8Array } {
    let v: { accepted?: Terms; payload?: { transaction?: unknown } };
    try { v = JSON.parse(Buffer.from(header, 'base64').toString('utf8')); } catch { throw new Unpaid('invalid_payload', 'the payment header is JSON in base64'); }
    const memo = v?.accepted?.extra?.memo, sent = v?.payload?.transaction;
    if (typeof memo !== 'string' || typeof sent !== 'string') throw new Unpaid('invalid_payload', 'the payment names what it accepted and carries a transaction');
    return { seal: memo.split('/').at(-1)!, bytes: Buffer.from(sent, 'base64') };
  }

  /** Puts the payment on chain and opens the answer. The same payment sent twice opens it twice and is paid once. */
  async take(header: string): Promise<{ header: string; body: object }> {
    const { seal, bytes } = this.read(header), h = this.held.get(seal);
    if (!h) throw new Unpaid('invalid_payment_requirements', 'nobody is holding that answer any more; ask again');
    const { tx, payer } = checkPayment(bytes, await this.terms(seal));
    if (h.paid) { if (h.paid.payer !== payer.toBase58()) throw new Unpaid('duplicate_settlement', 'somebody else has paid for this answer'); }
    else {
      h.going ??= this.settle(h, tx, payer).finally(() => { h.going = undefined; });
      const paid = await h.going;
      if (paid.payer !== payer.toBase58()) throw new Unpaid('duplicate_settlement', 'somebody else has paid for this answer');
    }
    const paid = h.paid!;
    return {
      header: b64({ success: true, transaction: paid.transaction, network: this.o.network ?? MAINNET, payer: paid.payer, amount: paid.micro }),
      body: { ...h.answer.body, quorum: { ...(h.answer.body.quorum as object | undefined), receipt: { transaction: paid.transaction, memo: this.memo(seal), seal, nonce: h.nonce, seal_is: 'sha256 of the nonce, a line break and the answer', paid: this.legs(h) } } },
    };
  }

  private async settle(h: Held, tx: VersionedTransaction, payer: PublicKey): Promise<Paid> {
    const { conn } = this.o;
    tx.signatures[0] = this.pays(tx.message.serialize());
    const id = bs58.encode(tx.signatures[0]), raw = tx.serialize(), was = h.sent;
    if (was && was.id !== id) {
      const s = (await conn.getSignatureStatuses([was.id]).catch(() => null))?.value[0];
      if (s && !s.err && s.confirmationStatus !== 'processed') return this.done(h, was.id, was.payer);
      if (!s?.err && this.now() - was.at < ARRIVES_MS) throw new Unpaid('settlement_timeout', 'an earlier payment for this answer can still arrive; send that one again');
    }
    try {
      await conn.sendRawTransaction(raw, { preflightCommitment: 'confirmed', maxRetries: 3 });
    } catch (e) {
      const why = maskRpc((e as Error).message);
      if (!/already been processed/i.test(why)) throw new Unpaid('transaction_simulation_failed', /insufficient|0x1\b|invalid account data|account ?not ?found|uninitialized/i.test(why) ? 'that wallet does not have enough USDC' : /blockhash/i.test(why) ? 'the payment took too long; ask for the terms again' : 'Solana did not take the payment');
    }
    h.sent = { id, payer: payer.toBase58(), at: this.now() };
    for (let i = 0; i < 45; i++) {
      const s = (await conn.getSignatureStatuses([id]).catch(() => null))?.value[0];
      if (s?.err) { h.sent = undefined; throw new Unpaid('invalid_transaction_state', 'the payment failed on chain'); }
      if (s && s.confirmationStatus !== 'processed') return this.done(h, id, payer.toBase58());
      if (i % 5 === 4) await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
      await new Promise((r) => setTimeout(r, i < 10 ? 400 : 1_000));
    }
    throw new Unpaid('settlement_timeout', 'the payment is not on chain yet; send the same one again');
  }

  private done(h: Held, transaction: string, payer: string): Paid {
    const p = (h.paid = { transaction, payer, micro: this.o.priceMicro.toString(), at: new Date(this.now()).toISOString() }), c = this.count, seats = h.splits.reduce((n, s) => n + BigInt(s.amount), 0n);
    c.answers++;
    c.micro = (BigInt(c.micro) + this.o.priceMicro).toString();
    c.toSeatsMicro = (BigInt(c.toSeatsMicro) + seats).toString();
    c.last = [{ transaction: p.transaction, at: p.at, micro: p.micro, tokens: h.answer.tokens, calls: h.answer.calls, paid: h.splits.map((s) => ({ wallet: s.payTo, micro: s.amount })), payer, ...(this.o.ours?.includes(payer) ? { ours: true as const } : {}) }, ...c.last].slice(0, 20);
    return p;
  }

  view() {
    const { priceMicro, payTo, url, network } = this.o;
    return { priceMicro: priceMicro.toString(), toSeats: TO_SEATS, payTo: payTo.toBase58(), url, network: network ?? MAINNET, ...this.count };
  }
}
