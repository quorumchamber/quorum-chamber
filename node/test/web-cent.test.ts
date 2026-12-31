// The page that sells an answer builds the payment in the browser, without web3.js. The till has to take it as it is, and
// the page has to notice words that aren't the ones that were sealed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { ed25519Verify } from '../src/keys.ts';
import { checkPayment, sealOf, shareOut, type Terms } from '../src/real/till.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { b58decode } = await site('b58.ts'), { unsigned } = await site('tx.ts'), { cents, payment, postOfPaid, unbroken } = await site('cent.ts');

const key = () => Keypair.generate(), HASH = key().publicKey.toBase58(), till = key(), shop = key().publicKey.toBase58(), usdc = key().publicKey.toBase58();
const terms = (splits: Terms['extra']['splits'], amount = '10000') => ({
  scheme: 'exact' as const, network: 'solana:x', amount, asset: usdc, payTo: shop, maxTimeoutSeconds: 60,
  extra: { feePayer: till.publicKey.toBase58(), memo: `quorum/3/${'ab'.repeat(32)}`, recentBlockhash: HASH, ...(splits?.length ? { splits } : {}) },
});
/** Signs as a wallet that is asked for a signature and nothing else. */
const sign = (bytes: Uint8Array, who: Keypair) => { const tx = VersionedTransaction.deserialize(bytes); tx.sign([who]); return tx; };

test('the till takes the payment the page builds, for nobody, one, three and eight holders', async () => {
  for (const wallets of [0, 1, 3, 8]) {
    const me = key(), t = terms(shareOut(10_000n, Array.from({ length: wallets }, (_, i): [string, number] => [key().publicKey.toBase58(), 50 + i * 31]))), bytes = await payment(t, me.publicKey.toBase58());
    assert.ok(bytes.length <= 1232, `${bytes.length} bytes for ${wallets}`);
    const got = checkPayment(sign(bytes, me).serialize(), t);
    assert.ok(got.payer.equals(me.publicKey));
    // The till only adds its own name for the fee.
    got.tx.sign([till]);
    const said = got.tx.message.serialize();
    [till, me].forEach((k, i) => assert.ok(ed25519Verify(k.publicKey.toBytes(), said, got.tx.signatures[i])));
  }
});

test('a holder can buy an answer they checked', async () => {
  const me = key(), t = terms([{ payTo: me.publicKey.toBase58(), amount: '9000' }]);
  checkPayment(sign(await payment(t, me.publicKey.toBase58()), me).serialize(), t);
});

test('the page signs for no more than five cents, and never for shares above the price', async () => {
  const me = key().publicKey.toBase58();
  await assert.rejects(payment(terms([], '50001'), me), /nothing was signed/);
  await assert.rejects(payment(terms([{ payTo: key().publicKey.toBase58(), amount: '10000' }]), me), /nothing was signed/);
  await payment(terms([], '50000'), me);
});

test('whoever pays the fee stands in no instruction', () => {
  const me = key().publicKey.toBytes(), us = till.publicKey.toBytes(), program = key().publicKey.toBytes();
  assert.throws(() => unsigned(me, [{ program, metas: [{ key: us, writable: true }], data: new Uint8Array() }], HASH, us), /no other part/);
  assert.equal(unsigned(me, [{ program, metas: [{ key: me, signer: true }], data: new Uint8Array() }], HASH)[0], 1, 'and without a sponsor one signature is still all there is');
  assert.equal(b58decode(HASH).length, 32);
});

test('changed words break the seal', async () => {
  const nonce = 'a1'.repeat(16), words = 'The Earth turns — “away”, slowly.\n', open = (content: string) => ({ choices: [{ message: { content } }], quorum: { receipt: { transaction: 'x', seal: sealOf(nonce, words), nonce, paid: [] } } });
  assert.equal(await unbroken(open(words)), true);
  assert.equal(await unbroken(open(words.trim())), false);
  assert.equal(await unbroken(open(words.replace('slowly', 'quickly'))), false);
});

test('parts of a cent line up', () => {
  assert.deepEqual([cents(9000), cents('5356', 3), cents(2300, 3), cents(1001, 3), cents(10_000)], ['0.90¢', '0.536¢', '0.230¢', '0.100¢', '1.00¢']);
});

test('a paid answer goes to X with its question, what happened to the cent, and the page, inside one post', () => {
  const read = (u: string) => new URL(u).searchParams;
  const none = read(postOfPaid('Why is the sky blue?', 0)), three = read(postOfPaid('Why is the sky blue?', 3)), one = read(postOfPaid('Why is the sky blue?', 1));
  assert.equal(none.get('url'), 'https://quorumchamber.com/settle/');
  assert.match(none.get('text')!, /“Why is the sky blue\?”/);
  assert.match(none.get('text')!, /Sealed before I paid\. Settled in one Solana transaction\.$/);
  assert.match(three.get('text')!, /The 3 holders who checked it got 90% in one Solana transaction/);
  assert.match(one.get('text')!, /The holder who checked it got 90%/);
  const long = 'Explain, in plain words and with one example from cooking, why a mixture of experts model only wakes a few experts for every word it writes';
  const cut = read(postOfPaid(long, 8)).get('text')!;
  assert.match(cut, /…”/);
  assert.ok(cut.length + 1 + 23 <= 280, `fits in a post: ${cut.length + 24}`);
});
