// The site builds its own claim transaction in the browser, without web3.js. It has to be the one this package would send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Message, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { bitsOf, ins, pda } from '../src/chain/program.ts';
import { RELAY_URL, relayEndpoint } from '../src/relay/relay.ts';

// Loaded by address, because the site is compiled under its own rules.
const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { b58encode } = await site('b58.ts'), { unsigned } = await site('tx.ts');
const { claimIxs, pick, places, prepare, relayAddress, seatBits } = await site('claim.ts');
const { takenBy } = await site('floor.ts');

const MODEL = 2, mint = Keypair.generate().publicKey, blockhash = Keypair.generate().publicKey.toBase58();

/** What a wallet would read out of the bytes the site hands it. */
function read(tx: Uint8Array) {
  assert.equal(tx[0], 1, 'one signature');
  assert.ok(tx.subarray(1, 65).every((b) => b === 0), 'and it is left for the wallet');
  const message = Message.from(tx.subarray(65)), back = Transaction.populate(message, []);
  assert.deepEqual(Buffer.from(message.serialize()), Buffer.from(tx.subarray(65)), 'nothing is left over');
  return { message, back };
}
const plain = (ixs: Transaction['instructions'], payer: PublicKey) => ixs.map((ix) => ({
  program: ix.programId.toBase58(), data: ix.data.toString('hex'), keys: ix.keys.map((k) => ({ key: k.pubkey.toBase58(), signer: k.isSigner, writable: k.isWritable || k.pubkey.equals(payer) })),
}));

test('the addresses the site derives are the program addresses', async () => {
  for (let i = 0; i < 12; i++) {
    const wallet = Keypair.generate().publicKey, at = await places(wallet.toBytes(), mint.toBase58(), MODEL);
    assert.equal(b58encode(at.config), pda.config().toBase58());
    assert.equal(b58encode(at.model), pda.model(MODEL).toBase58());
    assert.equal(b58encode(at.node), pda.node(pda.model(MODEL), wallet).toBase58());
    assert.equal(b58encode(at.tokens), pda.ata(wallet, mint).toBase58());
  }
});

test('a first claim registers the machine, writes the seats and leaves the node key its fee, in one signature', async () => {
  const wallet = Keypair.generate().publicKey, node = Keypair.generate().publicKey, seats = [0, 7, 8, 41, 79];
  const at = await places(wallet.toBytes(), mint.toBase58(), MODEL);
  const ixs = await claimIxs(at, { wallet: wallet.toBytes(), nodeKey: node.toBytes(), seats, total: 80, now: null, fee: 10_000_000n });
  const { message, back } = read(unsigned(wallet.toBytes(), ixs, blockhash));
  assert.equal(message.recentBlockhash, blockhash);
  assert.ok(back.feePayer!.equals(wallet));
  const endpoint = relayEndpoint(RELAY_URL, node);
  assert.equal(relayAddress(node.toBase58()), endpoint);
  const want = new Transaction({ feePayer: wallet, recentBlockhash: blockhash }).add(
    ins.registerNode(wallet, MODEL, node, endpoint, 0), ins.setSeats(wallet, MODEL, 0, bitsOf(seats, 10), pda.ata(wallet, mint)),
    SystemProgram.transfer({ fromPubkey: wallet, toPubkey: node, lamports: 10_000_000 }));
  const asSent = Transaction.populate(want.compileMessage(), []);
  assert.deepEqual(plain(back.instructions, wallet), plain(asSent.instructions, wallet));
  assert.deepEqual({ ...message.header }, { ...want.compileMessage().header });
});

test('a wallet with a node moves it to the new machine, and one already there only changes its seats', async () => {
  const wallet = Keypair.generate().publicKey, old = Keypair.generate().publicKey, node = Keypair.generate().publicKey;
  const at = await places(wallet.toBytes(), mint.toBase58(), MODEL), endpoint = relayEndpoint(RELAY_URL, node);
  const order = { wallet: wallet.toBytes(), nodeKey: node.toBytes(), seats: [3], total: 80, fee: 0n };
  const put = ins.setSeats(wallet, MODEL, 0, bitsOf([3], 10), pda.ata(wallet, mint));
  const cases = [
    { now: { nodeKey: old.toBytes(), endpoint: relayAddress(old.toBase58()) }, want: [ins.updateNode(wallet, MODEL, { nodeKey: node, endpoint, active: true }), put] },
    { now: { nodeKey: node.toBytes(), endpoint }, want: [put] },
  ];
  for (const c of cases) {
    const { back } = read(unsigned(wallet.toBytes(), await claimIxs(at, { ...order, now: c.now }), blockhash));
    const sent = Transaction.populate(new Transaction({ feePayer: wallet, recentBlockhash: blockhash }).add(...c.want).compileMessage(), []);
    assert.deepEqual(plain(back.instructions, wallet), plain(sent.instructions, wallet));
  }
});

test('only the wallet may be asked to sign', () => {
  const [a, b] = [Keypair.generate().publicKey.toBytes(), Keypair.generate().publicKey.toBytes()];
  assert.throws(() => unsigned(a, [{ program: b, metas: [{ key: b, signer: true }], data: new Uint8Array() }], blockhash));
});

test('seats are picked in a row off the front bench, and a big holder may take the front too', () => {
  const s = { total: 80, front: seatBits([10, 11, 12], 80), node: null, held: 9_500, perSeat: 1_000, frontMin: 1_000_000 };
  for (let i = 0; i < 40; i++) {
    const got = pick(s, Keypair.generate().publicKey.toBytes(), 9);
    assert.equal(new Set(got).size, 9);
    assert.ok(got.every((x: number) => x >= 0 && x < 80 && ![10, 11, 12].includes(x)));
  }
  assert.equal(pick(s, new Uint8Array(32), 500).length, 77);
  assert.equal(pick({ ...s, held: 1_000_000 }, new Uint8Array(32), 500).length, 80);
  const has = { ...s, node: { seats: [0, 1, 40] } };
  assert.deepEqual(pick(has, new Uint8Array(32), 3), [0, 1, 40], 'the seats it has are kept');
  assert.deepEqual(pick(has, new Uint8Array(32), 5), [0, 1, 2, 3, 40]);
  assert.deepEqual(pick(has, new Uint8Array(32), 2), [0, 1]);
  assert.deepEqual(pick(s, new Uint8Array(32), 3, 50), [50, 51, 52], 'a seat that was asked for comes first');
  assert.deepEqual(pick(has, new Uint8Array(32), 5, 50), [0, 1, 40, 50, 51], 'and the ones it has stay');
  assert.deepEqual(pick(has, new Uint8Array(32), 2, 50), [0, 50]);
  assert.deepEqual(pick(s, new Uint8Array(32), 3, null, [61, 9, 44, 20]), [9, 44, 61], 'the keenest seats of a subject come first');
  assert.deepEqual(pick(s, new Uint8Array(32), 6, null, [61, 9]), [9, 61, ...pick(s, new Uint8Array(32), 4)].sort((a, b) => a - b), 'and the row fills the rest');
  const taken = new Set([0, 1, 2, 44]);
  assert.deepEqual(pick(s, new Uint8Array(32), 3, null, [], taken), [3, 4, 5], 'a seat nobody holds comes before one that would be shared');
  assert.deepEqual(pick(s, new Uint8Array(32), 3, null, [61, 44, 9, 20], taken), [9, 20, 61], 'in a subject too');
  assert.deepEqual(pick(s, new Uint8Array(32), 2, 1, [], taken), [1, 3], 'unless it was asked for by number');
  assert.deepEqual(pick(has, new Uint8Array(32), 3, null, [], taken), [0, 1, 40], 'and a wallet keeps what it has');
  assert.equal(pick(s, new Uint8Array(32), 500, null, [], taken).length, 77, 'shared seats are still there when the free ones run out');
  assert.ok(!pick(s, new Uint8Array(32), 5, null, [10, 11, 12, 9]).some((x: number) => x >= 10 && x <= 12), 'the front bench stays shut to a wallet that is short of it');
});

test('a wallet short of SOL still gets its seats: the node key is left what the wallet can spare', async (t) => {
  // A chain that charges a registration and a network fee, and holds everyone to the rent an empty account keeps.
  const REGISTER = 1_100_000, NETWORK = 5_000, RENT = 890_880, wallet = Keypair.generate().publicKey, node = Keypair.generate().publicKey;
  let has = 0, tries: { gift: number; replaced: boolean }[] = [];
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body), say = (value: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value } }));
    if (method === 'getLatestBlockhash') return say({ blockhash });
    assert.equal(method, 'simulateTransaction');
    const { back } = read(Uint8Array.from(Buffer.from(params[0], 'base64'))), last = back.instructions.at(-1)!;
    const gift = last.programId.equals(SystemProgram.programId) ? Number(last.data.readBigUInt64LE(4)) : 0, left = has - NETWORK - REGISTER - gift;
    tries.push({ gift, replaced: params[1].replaceRecentBlockhash });
    if (has === 0) return say({ err: 'InvalidAccountForFee', logs: [] });
    if (left < 0) return say({ err: { InstructionError: [gift ? 2 : 0, { Custom: 1 }] }, logs: ['Transfer: insufficient lamports', 'failed: custom program error: 0x1'] });
    if (left < RENT || (gift > 0 && gift < RENT)) return say({ err: { InsufficientFundsForRent: { account_index: 0 } }, logs: [] });
    return say({ err: null, logs: [], accounts: [{ lamports: left }] });
  }) as unknown as typeof fetch;
  const at = await places(wallet.toBytes(), mint.toBase58(), MODEL);
  const claim = (lamports: number) => { has = lamports; tries = []; return prepare(at, { wallet: wallet.toBytes(), nodeKey: node.toBytes(), seats: [3], total: 80, now: null, fee: 10_000_000n }, lamports); };

  const rich = await claim(50_000_000);
  assert.deepEqual([rich.fee, rich.cost, tries.length], [10_000_000n, 11_105_000, 1]);
  assert.ok(tries[0].replaced, 'the trial does not depend on the server knowing our blockhash');
  const some = await claim(6_000_000);
  assert.ok(some.fee > 3_900_000n && some.fee < 4_000_000n, `it keeps what it must and gives the rest: ${some.fee}`);
  assert.ok(6_000_000 - some.cost >= RENT);
  const { back } = read(some.tx);
  assert.equal(back.instructions.at(-1)!.data.readBigUInt64LE(4), some.fee, 'and that is what the wallet is handed to sign');
  const little = await claim(2_500_000);
  assert.deepEqual([little.fee, little.cost], [0n, 1_105_000], 'too little to give: the seats alone');
  assert.equal(read(little.tx).back.instructions.length, 2);
  for (const none of [1_200_000, 0]) await assert.rejects(claim(none), /does not have enough SOL/);
});

test('the seats that have a holder are read out of the floor\'s bitmaps', () => {
  const bits = (...on: number[]) => { const b = Buffer.alloc(2); for (const i of on) b[i >> 3] |= 1 << (i & 7); return b.toString('base64'); };
  const h = { seats: 16, holders: [{ wallet: 'a', map: bits(0, 9), state: 'here' }, { wallet: 'b', map: bits(9, 15), state: 'away' }] };
  assert.deepEqual([...takenBy(h)].sort((a, b) => a - b), [0, 9, 15]);
  assert.deepEqual([...takenBy(h, 'a')], [9, 15], 'a wallet is not in its own way');
  h.holders[1] = { ...h.holders[1], state: 'short' };
  assert.deepEqual([...takenBy(h)], [0, 9], 'seats are free again once their wallet has too few tokens');
});
