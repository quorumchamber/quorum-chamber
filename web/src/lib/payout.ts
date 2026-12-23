// What a seat in a browser reads from Solana, and the transaction that turns its vouchers into USDC. The browser's own
// key signs and pays the network fee; the program pays the wallet. The instruction mirrors node/src/chain/program.ts, and
// node/test/web-tab-seat.test.ts holds the two together.
import { b58decode, b58encode } from './b58';
import { ATA_PROGRAM, TOKEN_PROGRAM, accounts, programAddress, rpc, text, view, type Raw } from './chain';
import { base64, disc, landed, u32, u64, type Places } from './claim';
import { voucherMessage, type Ledger, type Reads, type Tab, type Voucher } from './tabSeat';
import { joinBytes, unsigned, type Ix } from './tx';

const SYSTEM = new Uint8Array(32), ED25519 = 'Ed25519SigVerify111111111111111111111111111', IXS = 'Sysvar1nstructions1111111111111111111111111';
/** Least worth a transaction, in micro USDC. */
export const WORTH = 10_000n;
const FEE = 5_000n, KEEP_MS = 30_000, BUDGET = 60;

const kind = async (name: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', text(`account:${name}`) as BufferSource)).slice(0, 8);
/** The account's bytes if the program wrote them and they are what they should be. Anybody can make an account that only looks like one. */
async function ours(a: Raw | null, program: Uint8Array, name: string): Promise<Uint8Array | null> {
  if (!a || a.owner !== b58encode(program) || a.data.length < 8) return null;
  const want = await kind(name);
  return want.every((v, i) => a.data[i] === v) ? a.data : null;
}

export async function readTab(a: Raw | null, program: Uint8Array): Promise<Tab | null> {
  const b = await ours(a, program, 'Tab');
  if (!b) return null;
  const d = view(b);
  return { payer: b.slice(8, 40), sessionKey: b.slice(40, 72), mint: b.slice(72, 104), deposit: d.getBigUint64(112, true), paid: d.getBigUint64(120, true), closingAt: d.getBigInt64(136, true) };
}
export const readSlip = async (a: Raw | null, program: Uint8Array): Promise<bigint> => {
  const b = await ours(a, program, 'Slip');
  return b ? view(b).getBigUint64(104, true) : 0n;
};

const tokensOf = (owner: Uint8Array, mint: Uint8Array) => programAddress([owner, b58decode(TOKEN_PROGRAM), mint], b58decode(ATA_PROGRAM));
const slipOf = (at: Places, tab: Uint8Array, sessionKey: Uint8Array) => programAddress([text('slip'), tab, at.node, sessionKey], at.program);

export type Terms = { settleMint: Uint8Array; seatMint: Uint8Array; pricePerMCalls: bigint; tiers: { min: bigint; bp: number }[] };
export function readTerms(b: Uint8Array): Terms {
  const d = view(b);
  return {
    settleMint: b.slice(72, 104), seatMint: b.slice(104, 136), pricePerMCalls: d.getBigUint64(168, true),
    tiers: [{ min: d.getBigUint64(186, true), bp: d.getUint16(194, true) }, { min: d.getBigUint64(176, true), bp: d.getUint16(184, true) }],
  };
}
export async function terms(at: Places): Promise<Terms> {
  const [config] = await accounts([at.config]);
  if (!config) throw new Error('the public RPC did not answer');
  return readTerms(config.data);
}

/** The chain as a serving tab sees it: kept for half a minute, one question at a time, and never more than sixty a minute. */
export function chainReads(at: Places, t: Terms): Reads {
  const kept = new Map<string, { at: number; value: Promise<unknown> }>();
  let from = 0, used = 0;
  const once = <T>(key: string, load: () => Promise<T>, ms = KEEP_MS): Promise<T> => {
    const now = Date.now(), old = kept.get(key);
    if (old && now - old.at < ms) return old.value as Promise<T>;
    if (now - from >= 60_000) { from = now; used = 0; for (const [k, v] of kept) if (now - v.at > KEEP_MS) kept.delete(k); }
    if (used++ >= BUDGET) return Promise.reject(new Error('too many questions this minute'));
    const value = load();
    kept.set(key, { at: now, value });
    value.catch(() => kept.delete(key));
    return value;
  };
  return {
    tab: (address) => once(`tab:${address}`, async () => readTab((await accounts([b58decode(address)]))[0], at.program)),
    rateBp: (payer) => once(`rate:${b58encode(payer)}`, async () => {
      const [a] = await accounts([await tokensOf(payer, t.seatMint)]), held = a && a.owner === TOKEN_PROGRAM && a.data.length >= 72 ? view(a.data).getBigUint64(64, true) : 0n;
      return t.tiers.find((x) => held >= x.min)?.bp ?? 0;
    }),
    redeemed: (address, sessionKey) => once(`slip:${address}:${b58encode(sessionKey)}`, async () => readSlip((await accounts([await slipOf(at, b58decode(address), sessionKey)]))[0], at.program), 5_000),
  };
}

export async function redeemIxs(at: Places, o: { caller: Uint8Array; wallet: Uint8Array; tab: Uint8Array; mint: Uint8Array; sessionKey: Uint8Array; voucher: Voucher }): Promise<Ix[]> {
  const message = voucherMessage(o.tab, at.node, o.voucher.cumulative, o.voucher.usageHash), head = new Uint8Array(16), d = view(head);
  // One signature, then where in this same instruction its key, itself and the message are.
  head[0] = 1;
  [48, 0xffff, 16, 0xffff, 112, message.length, 0xffff].forEach((v, i) => d.setUint16(2 + i * 2, v, true));
  const [slip, vault, purse] = await Promise.all([slipOf(at, o.tab, o.sessionKey), tokensOf(o.tab, o.mint), tokensOf(o.wallet, o.mint)]);
  const w = (key: Uint8Array) => ({ key, writable: true }), r = (key: Uint8Array | string) => ({ key: typeof key === 'string' ? b58decode(key) : key });
  return [
    { program: b58decode(ED25519), metas: [], data: joinBytes(head, o.sessionKey, o.voucher.signature, message) },
    {
      program: at.program, data: joinBytes(await disc('redeem'), u64(o.voucher.cumulative), o.voucher.usageHash),
      metas: [{ key: o.caller, signer: true, writable: true }, w(at.config), r(at.model), w(at.node), w(o.tab), w(slip), r(o.mint), w(vault), r(o.wallet), w(purse), r(at.tokens), r(IXS), r(TOKEN_PROGRAM), r(ATA_PROGRAM), r(SYSTEM)],
    },
  ];
}

/** Closes the slip of a tab that is gone. The SOL it held goes to the wallet. */
export async function closeSlipIx(at: Places, o: { caller: Uint8Array; wallet: Uint8Array; tab: Uint8Array; sessionKey: Uint8Array }): Promise<Ix> {
  return {
    program: at.program, data: await disc('close_slip'),
    metas: [{ key: o.caller, signer: true, writable: true }, { key: at.node }, { key: await slipOf(at, o.tab, o.sessionKey), writable: true }, { key: o.tab }, { key: o.wallet, writable: true }],
  };
}

export type Signer = { raw: Uint8Array; sign: (m: Uint8Array) => Promise<Uint8Array> };

/** Signs with this browser's key and waits until Solana has it. */
async function send(by: Signer, ixs: Ix[]): Promise<string> {
  const { value } = await rpc<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const tx = unsigned(by.raw, ixs, value.blockhash);
  tx.set(await by.sign(tx.slice(65)), 1);
  return landed(b58decode(await rpc<string>('sendTransaction', [base64(tx), { encoding: 'base64', preflightCommitment: 'confirmed' }])));
}

export type Paid = { tab: string; micro: bigint; signature: string };

/**
 * Redeems the best voucher of every tab that owes more than it has paid. Whatever fails is left for the next round.
 * `seen` is filled with what each tab has paid so far, as the chain has it. `over` is told of a tab that is gone, once its
 * slip is closed.
 */
export async function payOut(at: Places, by: Signer, wallet: Uint8Array, ledgers: ReadonlyMap<string, Ledger>, seen = new Map<string, bigint>(), over?: (tab: string) => Promise<void>): Promise<{ paid: Paid[]; failed: number }> {
  const paid: Paid[] = [];
  let failed = 0;
  for (const [address, l] of ledgers) {
    if (!l.best) continue;
    // Calls keep arriving while the transaction is in flight, so hold on to the voucher that was actually sent.
    const voucher = l.best, tab = b58decode(address), sessionKey = b58decode(l.sessionKey);
    try {
      const slip = await slipOf(at, tab, sessionKey), [a, b] = await accounts([tab, slip]), t = await readTab(a, at.program), before = await readSlip(b, at.program);
      // A tab that is gone has nothing left to pay with.
      seen.set(address, t && b58encode(t.sessionKey) === l.sessionKey ? before : voucher.cumulative);
      if (!t && b && b.owner === b58encode(at.program)) {
        await send(by, [await closeSlipIx(at, { caller: by.raw, wallet, tab, sessionKey })]);
        await over?.(address);
      }
      if (!t || b58encode(t.sessionKey) !== l.sessionKey) continue;
      const owed = voucher.cumulative - before, left = t.deposit - t.paid, due = owed < left ? owed : left;
      if (due <= (t.closingAt !== 0n ? 0n : WORTH)) continue;
      const signature = await send(by, await redeemIxs(at, { caller: by.raw, wallet, tab, mint: t.mint, sessionKey, voucher }));
      const after = await accounts([slip]).then(([s]) => readSlip(s, at.program), () => 0n);
      seen.set(address, after > before ? after : voucher.cumulative);
      paid.push({ tab: address, micro: after > before ? after - before : due, signature });
    } catch {
      failed++;
    }
  }
  return { paid, failed };
}

export const balance = async (key: Uint8Array): Promise<bigint> => BigInt((await rpc<{ value: number }>('getBalance', [b58encode(key), { commitment: 'confirmed' }])).value);

/** Sends all the SOL this browser's key has left to the wallet. Null when there is nothing worth sending. */
export async function empty(by: Signer, wallet: Uint8Array): Promise<string | null> {
  const has = await balance(by.raw);
  if (has <= FEE) return null;
  return send(by, [{ program: SYSTEM, data: joinBytes(u32(2), u64(has - FEE)), metas: [{ key: by.raw, signer: true, writable: true }, { key: wallet, writable: true }] }]);
}
