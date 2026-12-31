import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { MOST_MICRO, paymentFor } from '../src/paying.ts';
import { checkPayment, type Terms } from '../src/real/till.ts';

const till = Keypair.generate(), buyer = Keypair.generate(), shop = Keypair.generate().publicKey, usdc = Keypair.generate().publicKey, holders = [0, 1, 2].map(() => Keypair.generate().publicKey);
const terms = (amount = '10000', splits: [string, number][] = []): Terms => ({
  scheme: 'exact', network: 'solana:x', amount, asset: usdc.toBase58(), payTo: shop.toBase58(), maxTimeoutSeconds: 60,
  extra: { feePayer: till.publicKey.toBase58(), memo: `quorum/3/${'ab'.repeat(32)}`, recentBlockhash: Keypair.generate().publicKey.toBase58(), ...(splits.length ? { splits: splits.map(([w, n]) => ({ payTo: w, amount: String(n) })) } : {}) },
});

test('what the command line signs is what the till takes, with and without holders to pay', () => {
  for (const t of [terms(), terms('10000', [[holders[0].toBase58(), 5_400], [holders[1].toBase58(), 2_400], [holders[2].toBase58(), 1_200]])]) {
    const { payer } = checkPayment(paymentFor(t, buyer), t);
    assert.ok(payer.equals(buyer.publicKey));
  }
});

test('it never signs for more than five cents, or for splits that leave nothing to the one who answered', () => {
  assert.throws(() => paymentFor(terms(String(MOST_MICRO + 1n)), buyer), /price is not what it should be/);
  assert.throws(() => paymentFor(terms('10000', [[holders[0].toBase58(), 10_000]]), buyer), /price is not what it should be/);
  const t = terms(); delete t.extra.recentBlockhash;
  assert.throws(() => paymentFor(t, buyer), /no blockhash/);
});
