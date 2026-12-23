// A browser tab can hold seats too. It has to be the seat this package runs: same answers, same terms, same payout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { ACCOUNT, ins, pda, programId, type TabAccount } from '../src/chain/program.ts';
import { encodeVoucher, redeemInstructions, signVoucher, usageHash } from '../src/chain/voucher.ts';
import { Seat, toyRuntime, type SeatChain } from '../src/seat/server.ts';
import { Swarm, type Replica, type SwarmEvent } from '../src/floor/swarm.ts';
import { Relay, relayEndpoint } from '../src/relay/relay.ts';
import { TOY, encode, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { TabSeat, link, toySeats } = await site('tabSeat.ts'), { readTab, readSlip, readTerms, redeemIxs, closeSlipIx, chainReads } = await site('payout.ts'), { places } = await site('claim.ts'), { unsigned } = await site('tx.ts');

const PRICE = 2_000_000_000n, key = () => Keypair.generate(), NONE = new Uint8Array(0);
type Held = { account: TabAccount; redeemed: bigint };
const account = (session: PublicKey, over: Partial<TabAccount> = {}): TabAccount => ({ payer: key().publicKey, sessionKey: session, mint: key().publicKey, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n, ...over });

/** The same tabs, read the way each of the two reads them. */
function chains(tabs: Map<string, Held>, rate = 0) {
  const mine: SeatChain = { tab: async (t) => { const h = tabs.get(t.toBase58()); if (h === undefined && t.equals(PublicKey.default)) throw new Error('no rpc'); return h?.account ?? null; }, rateBp: async () => rate, redeemed: async (t) => tabs.get(t.toBase58())!.redeemed };
  const theirs = {
    tab: async (t: string) => { const a = await mine.tab(new PublicKey(t)); return a && { ...a, payer: a.payer.toBytes(), sessionKey: a.sessionKey.toBytes(), mint: a.mint.toBytes() }; },
    rateBp: async () => rate, redeemed: async (t: string) => tabs.get(t)!.redeemed,
  };
  return { mine, theirs };
}

test('a seat in a tab gives the answers and the refusals a node gives, word for word', async () => {
  const session = key(), other = key(), open = key().publicKey, closing = key().publicKey, small = key().publicKey, node = key().publicKey;
  const tabs = new Map<string, Held>([
    [open.toBase58(), { account: account(session.publicKey), redeemed: 0n }],
    [closing.toBase58(), { account: account(session.publicKey, { closingAt: 9n }), redeemed: 0n }],
    [small.toBase58(), { account: account(session.publicKey, { deposit: 9_000n, paid: 2_000n }), redeemed: 1_000n }],
  ]);
  const { mine, theirs } = chains(tabs, 2_000), seats = [3, 4, 5, 61];
  const a = new Seat({ runtime: toyRuntime(TOY, seats), node, chain: mine, pricePerMCalls: PRICE, creditMicro: 20_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-tab-')), 's.json') });
  let notes: string | undefined;
  const b = new TabSeat({ node: node.toBase58(), runtime: toySeats(seats), pricePerMCalls: PRICE, reads: theirs, save: async (n: string) => { notes = n; } });
  let said = 0;
  const both = async (method: string, path: string, headers: Record<string, string> = {}, body: Uint8Array = NONE) => {
    const [x, y] = await Promise.all([a.hear(method, path, headers, () => Buffer.from(body)), b.hear(method, path, headers, body)]);
    assert.equal(y.status, x.status, `${method} ${path} ${JSON.stringify(headers)}: ${Buffer.from(y.body)}`);
    assert.deepEqual(y.headers, x.headers);
    assert.deepEqual(Buffer.from(y.body), Buffer.from(x.body), `${Buffer.from(x.body).subarray(0, 200)} against ${Buffer.from(y.body).subarray(0, 200)}`);
    said++;
    return x;
  };
  const note = (tab: PublicKey, amount: bigint, by = session) => encodeVoucher(signVoucher(signer(by.secretKey), tab, node, amount, usageHash(tab, node, 1n)));
  const vector = (i: number) => new Uint8Array(Float64Array.from({ length: 64 }, (_, j) => Math.sin(i * 64 + j) * 2).buffer);
  const call = (tab: string, list: string, x = vector(1), voucher?: string) => both('POST', '/v1/call', { 'x-quorum-tab': tab, 'content-type': 'application/octet-stream', 'x-quorum-seats': list, ...(voucher ? { 'x-quorum-voucher': voucher } : {}) }, x);
  const t = open.toBase58();

  await both('GET', '/v1/seat');
  await both('GET', '/v1/seat?ping=1');
  await both('GET', '/nowhere');
  await both('POST', '/v1/call');
  for (const bad of ['nonsense', key().publicKey.toBase58(), closing.toBase58(), PublicKey.default.toBase58()]) await call(bad, '3');
  for (const list of ['3', '3,4,61', '5', '9', '3,9', '', '3;4', 'x']) await call(t, list, vector(2));
  await call(t, '3', vector(1).slice(0, 100));
  await call(t, '3', vector(1), 'nonsense');
  await call(t, '3', vector(1), note(open, 5_000n, other));
  await call(t, '3', vector(1), note(closing, 5_000n));
  await call(t, '3', vector(1), note(open, 1n).replace(/\.[^.]+$/, '.2'));
  const asJson = (o: unknown) => both('POST', '/v1/call', { 'x-quorum-tab': t, 'content-type': 'application/json' }, new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)));
  await asJson({ seats: [4, 5], x: Buffer.from(vector(7)).toString('base64') });
  await asJson({ seats: [], x: '' });
  await asJson({ seats: [70], x: '' });
  await asJson('{');

  // The credit runs out, a voucher buys more, a smaller one changes nothing, and the tally can be asked for alone.
  let paid = 0n, refused = 0;
  for (let i = 0; i < 40; i++) {
    const r = await call(t, '3,4,5,61', vector(i), i % 9 === 8 ? note(open, (paid += 25_000n)) : i % 9 === 3 ? note(open, 10n) : undefined);
    refused += Number(r.status === 402);
  }
  assert.ok(refused > 3 && refused < 40, `${refused} refused`);
  await both('POST', '/v1/pay', { 'x-quorum-tab': t, 'x-quorum-voucher': note(open, paid + 5n) });
  // A tab is never answered past its deposit, less what it already paid others.
  for (let i = 0; i < 8; i++) await call(small.toBase58(), '3', vector(i));
  assert.equal((await call(small.toBase58(), '3', vector(1), note(small, 9_000n))).status, 402);
  assert.ok(said > 70);

  // Closing the tab and opening it again changes nothing that was agreed.
  const later = new TabSeat({ node: node.toBase58(), runtime: toySeats(seats), pricePerMCalls: PRICE, reads: theirs, notes });
  const l = later.ledgers.get(t), was = a.ledgers.get(t)!;
  assert.equal(l.best.cumulative, was.best!.cumulative);
  assert.deepEqual(Buffer.from(l.best.signature), was.best!.signature);
  await a.close();
});

test('tabs and a node hold a model together through the relay, and the words are the ones a single machine says', async () => {
  const relay = new Relay(), url = await relay.listen(), session = key(), tab = key().publicKey, node = key().publicKey;
  const { mine, theirs } = chains(new Map([[tab.toBase58(), { account: account(session.publicKey), redeemed: 0n }]]));
  const all = [...Array(seatCountOf(TOY)).keys()], plan = [all.filter((s) => s < 40), all.filter((s) => s >= 40), all.filter((s) => s % 2 === 0)], links: { stop(): void }[] = [], tabSeats: InstanceType<typeof TabSeat>[] = [];
  const replica = (address: PublicKey, endpoint: string, seats: number[], label: string): Replica => ({ address, authority: key().publicKey, endpoint, seats: new Set(seats), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n });
  const replicas: Replica[] = [];
  const native = new Seat({ runtime: toyRuntime(TOY, all), node, chain: mine, pricePerMCalls: PRICE, creditMicro: 200_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-tab-')), 's.json') });
  try {
    replicas.push(replica(node, await native.listen(), all, 'node'));
    for (const [i, seats] of plan.entries()) {
      const address = key().publicKey, own = key(), sign = signer(own.secretKey), seat = new TabSeat({ node: address.toBase58(), runtime: toySeats(seats), pricePerMCalls: PRICE, reads: theirs, creditMicro: 200_000n });
      await new Promise<void>((open) => links.push(link({ relay: url, address: own.publicKey.toBase58(), sign: async (m: Uint8Array) => sign(m), hear: seat.hear.bind(seat), onReach: (r: string) => { if (r === 'open') open(); } })));
      tabSeats.push(seat);
      replicas.push(replica(address, relayEndpoint(url, own.publicKey), seats, `tab ${i}`));
    }
    const events: SwarmEvent[] = [];
    const swarm = new Swarm({ shape: TOY, floor: floorWeights(TOY), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 200_000n, replicas, crossCheck: 1, probation: 3, fetchExpert: async (s) => expertWeights(TOY, s), onEvent: (e) => events.push(e) });
    const alone = await generate(floorWeights(TOY), encode('a tab'), 16, localExperts(TOY)), split = await swarm.generate(encode('a tab'), 16);
    assert.deepEqual(split.tokens, alone.tokens);
    assert.equal(fingerprint(split.traces), fingerprint(alone.traces));
    assert.ok(!events.some((e) => e.kind === 'caught'), 'nobody disagreed');
    await swarm.settle();
    for (const s of tabSeats) { assert.ok(s.served > 0); assert.ok(s.ledgers.get(tab.toBase58())!.best!.cumulative > 0n, 'and it holds a signed voucher'); }
  } finally {
    links.forEach((l) => l.stop());
    await native.close();
    await relay.close();
  }
});

test('a tab that loses the relay comes back by itself', async () => {
  let relay = new Relay();
  const url = await relay.listen(), port = Number(new URL(url).port), own = key(), sign = signer(own.secretKey), states: string[] = [];
  const until = async (what: string, ok: () => boolean) => { for (let i = 0; !ok(); i++) { if (i > 400) throw new Error(`never: ${what}`); await new Promise((r) => setTimeout(r, 20)); } };
  const l = link({ relay: url, address: own.publicKey.toBase58(), sign: async (m: Uint8Array) => sign(m), hear: async () => ({ status: 200, headers: {}, body: NONE }), onReach: (r: string) => states.push(r), checkMs: 100, answerMs: 300, waitMs: 50 });
  try {
    await until('open', () => states.at(-1) === 'open');
    await relay.close();
    await until('gone', () => states.at(-1) === 'connecting');
    relay = new Relay({ port });
    await relay.listen();
    await until('open again', () => states.at(-1) === 'open');
    // Another connection took its place without a word: the call it sends itself doesn't come back, so it takes the path again.
    const mine = relay.seats.get(own.publicKey.toBase58())!;
    relay.seats.delete(own.publicKey.toBase58());
    await until('back on the relay', () => { const now = relay.seats.get(own.publicKey.toBase58()); return !!now && now !== mine; });
  } finally {
    l.stop();
    await relay.close();
  }
});

test('the payout a tab sends is the one a node sends', async () => {
  const wallet = key().publicKey, own = key().publicKey, seatMint = key().publicKey, mint = key().publicKey, session = key(), tab = key().publicKey, blockhash = key().publicKey.toBase58();
  const at = await places(wallet.toBytes(), seatMint.toBase58(), 2), node = pda.node(pda.model(2), wallet);
  const voucher = signVoucher(signer(session.secretKey), tab, node, 123_456n, usageHash(tab, node, 77n));
  const want = redeemInstructions({ caller: own, modelId: 2, nodeAuthority: wallet, node, tab, mint, sessionKey: session.publicKey, holderTokens: pda.ata(wallet, seatMint), voucher });
  const ixs = await redeemIxs(at, { caller: own.toBytes(), wallet: wallet.toBytes(), tab: tab.toBytes(), mint: mint.toBytes(), sessionKey: session.publicKey.toBytes(), voucher });
  assert.deepEqual(ixs.map((i: { program: Uint8Array; data: Uint8Array }) => [new PublicKey(i.program).toBase58(), Buffer.from(i.data).toString('hex')]), want.map((i) => [i.programId.toBase58(), i.data.toString('hex')]));
  type M = { key: Uint8Array; signer?: boolean; writable?: boolean };
  assert.deepEqual(ixs[1].metas.map((m: M) => [new PublicKey(m.key).toBase58(), !!m.signer, !!m.writable]), want[1].keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]));
  const flat = (p: Uint8Array, d: Uint8Array, m: M[]) => [new PublicKey(p).toBase58(), Buffer.from(d).toString('hex'), m.map((x) => [new PublicKey(x.key).toBase58(), !!x.signer, !!x.writable])];
  const shut = await closeSlipIx(at, { caller: own.toBytes(), wallet: wallet.toBytes(), tab: tab.toBytes(), sessionKey: session.publicKey.toBytes() }), theirs = ins.closeSlip(own, 2, wallet, tab, session.publicKey);
  assert.deepEqual(flat(shut.program, shut.data, shut.metas), [theirs.programId.toBase58(), theirs.data.toString('hex'), theirs.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])]);
  assert.ok(unsigned(own.toBytes(), ixs, blockhash).length <= 1232, 'and it fits in a packet');
  assert.ok(Transaction.from(Buffer.from(unsigned(own.toBytes(), ixs, blockhash))).instructions.length === 2);
});

test('a tab reads only what the program wrote', async () => {
  const program = programId(), session = key().publicKey, payer = key().publicKey, mint = key().publicKey, n = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64LE(v); return b; };
  const data = new Uint8Array(Buffer.concat([ACCOUNT.Tab, payer.toBuffer(), session.toBuffer(), mint.toBuffer(), n(4n), n(500n), n(20n), n(1n), n(0n), Buffer.alloc(3)]));
  const raw = { lamports: 1, owner: program.toBase58(), data }, t = await readTab(raw, program.toBytes());
  assert.deepEqual([new PublicKey(t.sessionKey).toBase58(), t.deposit, t.paid, t.closingAt], [session.toBase58(), 500n, 20n, 0n]);
  assert.equal(await readTab({ ...raw, owner: key().publicKey.toBase58() }, program.toBytes()), null, 'an account somebody else wrote');
  assert.equal(await readTab({ ...raw, data: new Uint8Array(data).fill(0, 0, 8) }, program.toBytes()), null, 'an account of another kind');
  assert.equal(await readSlip(raw, program.toBytes()), 0n);
  const slip = new Uint8Array(Buffer.concat([ACCOUNT.Slip, key().publicKey.toBuffer(), key().publicKey.toBuffer(), session.toBuffer(), n(777n), Buffer.alloc(33)]));
  assert.equal(await readSlip({ ...raw, data: slip }, program.toBytes()), 777n);

  const config = new Uint8Array(260), d = new DataView(config.buffer);
  config.set(mint.toBytes(), 72);
  config.set(payer.toBytes(), 104);
  d.setBigUint64(168, 2_000_000n, true); d.setBigUint64(176, 10n, true); d.setUint16(184, 2_000, true); d.setBigUint64(186, 100n, true); d.setUint16(194, 3_500, true);
  const terms = readTerms(config);
  assert.deepEqual([new PublicKey(terms.settleMint).toBase58(), new PublicKey(terms.seatMint).toBase58(), terms.pricePerMCalls, terms.tiers], [mint.toBase58(), payer.toBase58(), 2_000_000n, [{ min: 100n, bp: 3_500 }, { min: 10n, bp: 2_000 }]]);

  // Strangers asking about tabs that don't exist can't make a browser flood the RPC.
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async () => { asked++; return new Response(JSON.stringify({ result: { value: [null] } })); }) as typeof fetch;
  try {
    const reads = chainReads(await places(payer.toBytes(), mint.toBase58(), 2), terms), one = key().publicKey.toBase58();
    await Promise.all(Array.from({ length: 50 }, () => reads.tab(one)));
    assert.equal(asked, 1);
    const many = await Promise.allSettled(Array.from({ length: 100 }, () => reads.tab(key().publicKey.toBase58())));
    assert.equal(asked, 60);
    assert.ok(many.some((m) => m.status === 'rejected'));
  } finally {
    globalThis.fetch = real;
  }
});
