// The site builds its own claim transaction in the browser, without web3.js. It has to be the one this package would send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Message, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { bitsOf, ins, pda } from '../src/chain/program.ts';
import { RELAY_URL, relayEndpoint } from '../src/relay/relay.ts';

// Loaded by address, because the site is compiled under its own rules.
const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { b58encode } = await site('b58.ts'), { unsigned } = await site('tx.ts');
const { claimIxs, pick, places, relayAddress, seatBits } = await site('claim.ts');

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
});
