import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey, type Connection, type TransactionInstruction } from '@solana/web3.js';
import { IX, pda, type SlipAccount, type TabAccount } from '../src/chain/program.ts';
import type { ChainReader } from '../src/chain/reader.ts';
import { redeemAll } from '../src/seat/redeem.ts';
import type { TabLedger } from '../src/seat/server.ts';

const key = () => Keypair.generate().publicKey;

test('the slip of a tab that is gone is closed once, and a slip of a living tab never is', async () => {
  const wallet = key(), caller = Keypair.generate(), session = key(), node = pda.node(pda.model(2), wallet);
  const [gone, never, alive, reopened] = [key(), key(), key(), key()];
  const t = (sessionKey: PublicKey): TabAccount => ({ payer: key(), sessionKey, mint: key(), id: 1n, deposit: 1_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n });
  const tabs = new Map([[alive.toBase58(), t(session)], [reopened.toBase58(), t(key())]]);
  const slips = new Map([gone, alive, reopened].map((k) => [k.toBase58(), { tab: k, node, sessionKey: session, redeemed: 40_000n, usageHash: Buffer.alloc(32) } satisfies SlipAccount]));
  const reader = {
    config: async () => ({ seatMint: PublicKey.default }), forget: () => {},
    tab: async (k: PublicKey) => tabs.get(k.toBase58()) ?? null, slip: async (k: PublicKey) => slips.get(k.toBase58()) ?? null,
  } as unknown as ChainReader;
  const ledger = (): TabLedger => ({ sessionKey: session, calls: 20n, best: { cumulative: 40_000n, usageHash: Buffer.alloc(32), signature: Buffer.alloc(64) }, rateBp: 0 });
  const ledgers = new Map([gone, never, alive, reopened].map((k) => [k.toBase58(), ledger()])), sent: TransactionInstruction[] = [];
  let refuse = true;
  const run = () => redeemAll({
    conn: null as unknown as Connection, reader, caller, modelId: 2, authority: wallet, ledgers, minMicro: 10_000n, over: (tab) => ledgers.delete(tab),
    send: async (_c, ixs) => { if (refuse) throw new Error('custom program error: 0x1'); sent.push(...ixs); return 'sig'; },
  });

  assert.deepEqual((await run()).map((r) => [r.tab, r.ok, r.closed]), [[gone.toBase58(), false, undefined]]);
  assert.equal(ledgers.size, 4, 'a refusal changes nothing');
  refuse = false;
  assert.deepEqual((await run()).map((r) => [r.tab, r.ok, r.closed, r.paid]), [[gone.toBase58(), true, true, 0n]]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].data, Buffer.from(IX.close_slip));
  assert.ok(sent[0].keys[2].pubkey.equals(pda.slip(gone, node, session)));
  assert.ok(sent[0].keys[4].pubkey.equals(wallet) && sent[0].keys[4].isWritable, 'the wallet gets the SOL');
  assert.ok(!ledgers.has(gone.toBase58()));
  assert.deepEqual(await run(), [], 'and it is not closed again');
});
