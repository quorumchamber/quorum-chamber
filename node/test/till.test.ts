import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { AddressLookupTableAccount, ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createApproveCheckedInstruction, createTransferCheckedInstruction, createTransferInstruction } from '@solana/spl-token';
import bs58 from 'bs58';
import { checkPayment, LIGHTHOUSE, MEMO_PROGRAM, sealOf, shareOut, Till, Unpaid, usdcOf, type Terms } from '../src/real/till.ts';
import { TOKEN_PROGRAM } from '../src/chain/program.ts';
import { randomChamber } from './random-moe.ts';

const till = Keypair.generate(), payer = Keypair.generate(), shop = Keypair.generate().publicKey, usdc = Keypair.generate().publicKey, holders = [0, 1, 2].map(() => Keypair.generate().publicKey), HASH = Keypair.generate().publicKey.toBase58();
const terms = (splits: [PublicKey, number][] = [], memo = 'quorum/3/abc'): Terms => ({
  scheme: 'exact', network: 'solana:x', amount: '10000', asset: usdc.toBase58(), payTo: shop.toBase58(), maxTimeoutSeconds: 60,
  extra: { feePayer: till.publicKey.toBase58(), memo, ...(splits.length ? { splits: splits.map(([w, n]) => ({ payTo: w.toBase58(), amount: String(n) })) } : {}) },
});
const move = (to: PublicKey, amount: number, mint = usdc, from = payer.publicKey, decimals = 6) => createTransferCheckedInstruction(usdcOf(from, mint), mint, usdcOf(to, mint), from, amount, decimals);
const memo = (s: string, keys: PublicKey[] = []) => new TransactionInstruction({ programId: MEMO_PROGRAM, keys: keys.map((pubkey) => ({ pubkey, isSigner: true, isWritable: false })), data: Buffer.from(s) });
const budget = (units = 60_000, price = 1) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price })];
const build = (ixs: TransactionInstruction[], o: { feePayer?: PublicKey; signers?: Keypair[]; tables?: AddressLookupTableAccount[] } = {}) => {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: o.feePayer ?? till.publicKey, recentBlockhash: HASH, instructions: ixs }).compileToV0Message(o.tables));
  tx.sign(o.signers ?? [payer]);
  return tx.serialize();
};
/** What an honest client sends for these terms. */
const honest = (t: Terms) => { const s = t.extra.splits ?? []; return [...budget(), move(shop, Number(t.amount) - s.reduce((n, x) => n + Number(x.amount), 0)), ...s.map((x) => move(new PublicKey(x.payTo), Number(x.amount))), memo(t.extra.memo)]; };
const refused = (ixs: TransactionInstruction[], t: Terms, code: RegExp, o = {}) => assert.throws(() => checkPayment(build(ixs, o), t), (e: Unpaid) => { assert.ok(e instanceof Unpaid, String(e)); assert.match(e.code, code, `${e.code}: ${e.message}`); return true; });

test('nine tenths of the price go to the wallets that checked, by their calls', () => {
  const [a, b, c] = holders.map((h) => h.toBase58());
  assert.deepEqual(shareOut(10_000n, []), []);
  assert.deepEqual(shareOut(10_000n, [[a, 5]]), [{ payTo: a, amount: '9000' }]);
  assert.deepEqual(shareOut(10_000n, [[a, 100], [b, 300], [c, 0]]), [{ payTo: b, amount: '6750' }, { payTo: a, amount: '2250' }]);
  assert.deepEqual(shareOut(10_000n, [[a, 1], [b, 1]], [a]), [{ payTo: b, amount: '9000' }]);
  const many = Array.from({ length: 30 }, (_, i): [string, number] => [Keypair.generate().publicKey.toBase58(), 7 + i]), out = shareOut(10_000n, many);
  assert.equal(out.length, 8);
  assert.ok(out.reduce((n, s) => n + Number(s.amount), 0) <= 9_000 && out.every((s) => Number(s.amount) > 0));
  assert.equal(out[0].payTo, many.at(-1)![0]);
});

test('an honest payment is taken, with splits, a guard from the wallet and room for the largest one', () => {
  for (const t of [terms(), terms([[holders[0], 6_000], [holders[1], 3_000]])]) {
    assert.ok(checkPayment(build(honest(t)), t).payer.equals(payer.publicKey));
    const guard = new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([5, 1, 2]) });
    checkPayment(build([guard, ...honest(t), guard]), t);
  }
  const full = terms(Array.from({ length: 8 }, () => [Keypair.generate().publicKey, 1_125]), `quorum/3/${'f'.repeat(64)}`), bytes = build(honest(full));
  checkPayment(bytes, full);
  assert.ok(bytes.length <= 1232, `${bytes.length} bytes`);
  // More than was asked for is the payer's business; it lands in the same place.
  checkPayment(build([...budget(), move(shop, 12_000), memo('quorum/3/abc')]), terms());
});

test('a payment that would cost the till anything, or pays somebody else, is refused', () => {
  const t = terms([[holders[0], 9_000]]), [limit, price, rest, split, note] = honest(t), us = till.publicKey;
  refused([limit, price, SystemProgram.transfer({ fromPubkey: us, toPubkey: payer.publicKey, lamports: 1 }), rest, split, note], t, /fee_payer/);
  refused([limit, price, move(shop, 1_000, usdc, us), split, note], t, /fee_payer/);
  refused([limit, price, rest, split, memo(t.extra.memo, [us])], t, /fee_payer/);
  refused([limit, price, rest, split, note, SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: shop, lamports: 1 })], t, /unknown_instruction/);
  refused([limit, price, rest, split, note, new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.from([1]) })], t, /unknown_instruction/);
  refused([limit, price, rest, split, note, new TransactionInstruction({ programId: LIGHTHOUSE, keys: [], data: Buffer.from([0]) })], t, /unknown_instruction/);
  refused([limit, price, createApproveCheckedInstruction(usdcOf(payer.publicKey, usdc), usdc, shop, payer.publicKey, 1, 6), rest, split, note], t, /no_transfer/);
  refused([limit, price, createTransferInstruction(usdcOf(payer.publicKey, usdc), usdcOf(shop, usdc), payer.publicKey, 1_000), split, note], t, /no_transfer/);
  refused([limit, price, move(shop, 999), split, note], t, /amount/);
  refused([limit, price, rest, move(holders[0], 8_999), note], t, /amount/);
  refused([limit, price, rest, move(holders[0], 9_001), note], t, /amount/);
  refused([limit, price, rest, move(holders[1], 9_000), note], t, /recipient/);
  refused([limit, price, split, rest, note], t, /recipient/);
  refused([limit, price, move(shop, 10_000), note], t, /unmatched/);
  refused([limit, price, rest, split, split, note], t, /unmatched/);
  refused([limit, price, move(shop, 1_000, Keypair.generate().publicKey), split, note], t, /mint/);
  refused([limit, price, rest, split], t, /memo/);
  refused([limit, price, rest, split, memo('quorum/3/other')], t, /memo/);
  refused([limit, price, rest, split, note, note], t, /memo/);
  refused([limit, price, note, rest, split], t, /unknown_instruction/);
  refused([limit, limit, rest, split, note], t, /unknown_instruction/);
  refused([...budget(400_000, 60_000), rest, split, note], t, /price/);
  refused([...budget(500_000, 0), rest, split, note], t, /price/);
  refused([budget(1, 20_000)[1], rest, split, note], t, /price/);
  const helper = Keypair.generate(), other = move(shop, 1_000, usdc, helper.publicKey);
  refused([limit, price, rest, other, split, note], t, /transaction/, { signers: [payer, helper] });
  refused(honest(t), t, /fee_payer/, { feePayer: payer.publicKey });
  const table = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [usdc, usdcOf(shop, usdc), usdcOf(holders[0], usdc)] } });
  refused(honest(t), t, /transaction/, { tables: [table] });
  const unsigned = VersionedTransaction.deserialize(build(honest(t)));
  unsigned.signatures[1] = new Uint8Array(64);
  assert.throws(() => checkPayment(unsigned.serialize(), t), { code: 'invalid_exact_svm_payload_signature' });
  const bytes = build(honest(t));
  for (let cut = 0; cut < bytes.length; cut += 7) assert.throws(() => checkPayment(bytes.slice(0, cut), t), Unpaid);
  // One wrong byte anywhere breaks the payer's signature at the latest.
  for (let at = 65; at < bytes.length; at += 3) { const b = bytes.slice(); b[at] ^= 1; assert.throws(() => checkPayment(b, t), Unpaid, `byte ${at}`); }
});

/** A chain that keeps what it is sent. `slow`: how many looks it takes until a payment is there. */
function chain(o: { slow?: number; fails?: string; err?: boolean } = {}) {
  const sent = new Map<string, { looks: number }>(), calls = { hash: 0, send: 0, accounts: 0 };
  return {
    o, sent, calls,
    getLatestBlockhash: async () => { calls.hash++; return { blockhash: HASH, lastValidBlockHeight: 1 }; },
    sendRawTransaction: async (raw: Uint8Array) => { calls.send++; if (o.fails) throw new Error(o.fails); const id = bs58.encode(VersionedTransaction.deserialize(raw).signatures[0]); if (!sent.has(id)) sent.set(id, { looks: 0 }); return id; },
    getSignatureStatuses: async (ids: string[]) => ({ value: ids.map((id) => { const s = sent.get(id); return !s || s.looks++ < (o.slow ?? 0) ? null : { err: o.err ? {} : null, confirmationStatus: 'confirmed' }; }) }),
    getMultipleAccountsInfo: async (keys: PublicKey[]) => { calls.accounts++; return keys.map((k) => (k.equals(usdcOf(holders[2], usdc)) ? null : { owner: TOKEN_PROGRAM })); },
  };
}
const open = (c: ReturnType<typeof chain>, now?: () => number) => new Till({ conn: c as never, key: till, payTo: shop, usdc, priceMicro: 10_000n, model: 3, url: 'https://x/pay', now });
const answer = (words = 'a quorum is enough members', looked: [PublicKey, number][] = [[holders[0], 30], [holders[1], 10], [holders[2], 500]]) => ({ words, tokens: 6, calls: 700, seats: 90, looked: looked.map(([w, n]): [string, number] => [w.toBase58(), n]), body: { choices: [{ message: { content: words } }], quorum: { checked: 3 } } });
const header = (t: Terms, bytes = build(honest(t))) => Buffer.from(JSON.stringify({ x402Version: 2, accepted: t, payload: { transaction: Buffer.from(bytes).toString('base64') } })).toString('base64');

test('an answer is sealed before it is paid for, opens once, and pays the holders who can be paid', async () => {
  const c = chain({ slow: 2 }), it = open(c), seal = await it.keep(answer()), asked = await it.ask(seal), t = await it.terms(seal);
  assert.ok(!JSON.stringify(asked).includes('enough members'), 'the words stay here until they are paid for');
  assert.ok(!Buffer.from(asked.header, 'base64').toString().includes('enough members'));
  assert.equal(JSON.parse(Buffer.from(asked.header, 'base64').toString()).accepts[0].extra.memo, `quorum/3/${seal}`);
  assert.deepEqual(t.extra.splits!.map((s) => [s.payTo, s.amount]), [[holders[0].toBase58(), '6750'], [holders[1].toBase58(), '2250']], 'the third has no USDC account');
  const h = header(t), [one, two] = await Promise.all([it.take(h), it.take(h)]) as any[];
  assert.equal(c.calls.send, 1);
  assert.deepEqual(one, two);
  const { receipt } = one.body.quorum;
  assert.equal(one.body.choices[0].message.content, 'a quorum is enough members');
  assert.equal(one.body.quorum.checked, 3);
  assert.equal(receipt.seal, createHash('sha256').update(`${receipt.nonce}\na quorum is enough members`).digest('hex'));
  assert.equal(receipt.seal, sealOf(receipt.nonce, 'a quorum is enough members'));
  assert.equal(JSON.parse(Buffer.from(one.header, 'base64').toString()).transaction, receipt.transaction);
  assert.ok(c.sent.has(receipt.transaction));
  assert.deepEqual([it.count.answers, it.count.micro, it.count.toSeatsMicro, it.count.last.length], [1, '10000', '9000', 1]);
  assert.equal(it.count.last[0].payer, payer.publicKey.toBase58(), 'the receipt names who bought it');
  assert.equal(it.count.last[0].ours, undefined, 'a wallet that is not ours is not marked');
  // Somebody whose line dropped asks again with the same payment and pays nothing more.
  assert.deepEqual(await it.take(h), one);
  assert.equal(c.calls.send, 1);
  const thief = Keypair.generate(), theirs = [...budget(), move(shop, 1_000, usdc, thief.publicKey), move(holders[0], 6_750, usdc, thief.publicKey), move(holders[1], 2_250, usdc, thief.publicKey), memo(t.extra.memo)];
  await assert.rejects(it.take(header(t, build(theirs, { signers: [thief] }))), { code: 'duplicate_settlement' });
  assert.equal(it.count.answers, 1);
});

test('no answer opens for a payment that did not arrive', async () => {
  for (const [o, code] of [[{ fails: 'custom program error: 0x1' }, 'transaction_simulation_failed'], [{ err: true }, 'invalid_transaction_state']] as const) {
    const it = open(chain(o)), t = await it.terms(await it.keep(answer()));
    await assert.rejects(it.take(header(t)), { code });
    assert.equal(it.count.answers, 0);
  }
  const it = open(chain());
  await assert.rejects(it.take(header(terms([], 'quorum/3/nothing'))), { code: 'invalid_payment_requirements' });
  await assert.rejects(it.take('not json'), { code: 'invalid_payload' });
  await assert.rejects(it.take(header({ ...terms(), extra: { ...terms().extra, memo: 7 as never } }, build(honest(terms())))), { code: 'invalid_payload' });
  // What a buyer says it accepted counts for nothing: the terms are the till's own.
  const seal = await it.keep(answer()), cheap = { ...(await it.terms(seal)), amount: '1' };
  cheap.extra = { ...cheap.extra, splits: undefined };
  await assert.rejects(it.take(header(cheap, build([...budget(), move(shop, 1), memo(cheap.extra.memo)]))), { code: 'split_leg_unmatched' });
});

test('a second payment for one answer waits until the first can no longer arrive', async () => {
  let at = 1_000_000;
  const c = chain(), it = open(c, () => at), t = await it.terms(await it.keep(answer('w', []))), first = build(honest(t)), other = build([...budget(70_000), ...honest(t).slice(2)]);
  const lost = c.sendRawTransaction;
  c.sendRawTransaction = async () => 'gone';
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((f: () => void) => real(f, 0)) as never;
  await assert.rejects(it.take(header(t, first)), { code: 'settlement_timeout' });
  globalThis.setTimeout = real;
  c.sendRawTransaction = lost;
  await assert.rejects(it.take(header(t, other)), { code: 'settlement_timeout' });
  assert.equal(c.calls.send, 0);
  at += 130_000;
  await it.take(header(t, other));
  assert.deepEqual([c.sent.size, it.count.answers], [1, 1]);
});

test('answers nobody pays for are let go, and one blockhash serves everybody for a few seconds', async () => {
  let at = 1_000_000;
  const c = chain(), it = open(c, () => at), seals: string[] = [];
  for (let i = 0; i < 320; i++) seals.push(await it.keep(answer(`words ${i}`)));
  assert.equal(it.has(seals[0]), false);
  assert.ok(it.has(seals.at(-1)!));
  await Promise.all(seals.slice(-20).map((s) => it.terms(s)));
  assert.equal(c.calls.hash, 1);
  assert.ok(c.calls.accounts <= 320);
  at += 11 * 60_000;
  await it.keep(answer('later'));
  assert.equal(it.has(seals.at(-1)!), false);
  await assert.rejects(it.terms(seals.at(-1)!), { code: 'invalid_payment_requirements' });
});

test('the paid door speaks x402 over HTTP and leaves the free one as it was', async () => {
  const c = chain(), room = await randomChamber({ till: (before) => new Till({ before, conn: c as never, key: till, payTo: shop, usdc, priceMicro: 10_000n, model: 3, url: 'https://x/pay' }) });
  const door = `${room.url}/pay/v1/chat/completions`, body = { messages: [{ role: 'user', content: 'hello chamber' }], max_tokens: 12, seed: 7 };
  const post = (b: unknown, headers: Record<string, string> = {}, to = door) => fetch(to, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof b === 'string' ? b : JSON.stringify(b) });
  const need = (r: Response) => JSON.parse(Buffer.from(r.headers.get('payment-required')!, 'base64').toString());
  try {
    const free = await (await post(body, {}, `${room.url}/v1/chat/completions`)).json() as any, asked = await post(body), told = await asked.text(), t = need(asked).accepts[0] as Terms;
    assert.equal(asked.status, 402);
    assert.match(asked.headers.get('access-control-expose-headers')!, /PAYMENT-REQUIRED/);
    assert.ok(Buffer.from(asked.headers.get('payment-required')!).length < 8_190, 'some clients refuse a longer header');
    assert.equal(JSON.parse(told).quorum.tokens, 12);
    const paid = await post(body, { 'PAYMENT-SIGNATURE': header(t) }), got = await paid.json() as any;
    assert.equal(paid.status, 200);
    assert.equal(got.choices[0].message.content, free.choices[0].message.content);
    assert.equal(got.quorum.fingerprint, free.quorum.fingerprint);
    assert.equal(JSON.parse(Buffer.from(paid.headers.get('payment-response')!, 'base64').toString()).transaction, got.quorum.receipt.transaction);

    // A payment that is wrong comes back with the reason and with terms that work.
    const other = need(await post(body)).accepts[0] as Terms, short = await post(body, { 'PAYMENT-SIGNATURE': header(other, build([...budget(), move(shop, 5), memo(other.extra.memo)])) });
    assert.equal(short.status, 402);
    assert.match(need(short).error, /has to be 10000/);
    assert.equal(need(short).accepts[0].extra.memo, other.extra.memo);
    assert.equal(JSON.parse(Buffer.from(short.headers.get('payment-response')!, 'base64').toString()).success, false);
    assert.equal((await post(body, { 'PAYMENT-SIGNATURE': 'nonsense' })).status, 402);

    for (const knock of [await fetch(door), await post('')]) { assert.equal(knock.status, 402); assert.equal(need(knock).accepts[0].amount, '10000'); }
    assert.equal((await post({ ...body, stream: true })).status, 400);
    assert.equal((await post('{')).status, 400);
    assert.equal((await fetch(`${room.url}/pay/a/${'0'.repeat(64)}`)).status, 404);
    assert.equal((await (await fetch(`${room.url}/v1/status`)).json() as any).till.answers, 1);
  } finally { await room.close(); }
  const closed = await randomChamber();
  try { assert.equal((await fetch(`${closed.url}/pay/v1/chat/completions`, { method: 'POST', body: '{}' })).status, 404, 'no till, no door'); } finally { await closed.close(); }
});

test('an answer one of our own wallets buys is marked as ours', async () => {
  const c = chain(), it = new Till({ conn: c as never, key: till, payTo: shop, usdc, priceMicro: 10_000n, model: 3, url: 'https://x/pay', ours: [payer.publicKey.toBase58()] });
  const seal = await it.keep(answer()), t = await it.terms(seal);
  await it.take(header(t));
  assert.deepEqual([it.count.last[0].payer, it.count.last[0].ours], [payer.publicKey.toBase58(), true]);
  assert.equal(JSON.parse(JSON.stringify(it.view())).last[0].ours, true, 'and the room shows it');
});
