import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { encodeVoucher, signVoucher, usageHash } from '../src/chain/voucher.ts';
import { toBytes } from '../src/model/toy.ts';
import { Seat, toyRuntime } from '../src/seat/server.ts';
import { TOY } from '../src/model/toy.ts';

// One call is one micro-unit here, so a deposit of 5 buys five calls.
async function serve(state: { deposit: bigint; paid: bigint; redeemed: bigint }) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, node = Keypair.generate().publicKey;
  let slipReads = 0;
  const seat = new Seat({
    runtime: toyRuntime(TOY, [0, 1]), node, pricePerMCalls: 1_000_000n, creditMicro: 100n, store: join(mkdtempSync(join(tmpdir(), 'quorum-deposit-')), 's.json'),
    chain: {
      tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: state.deposit, paid: state.paid, openedAt: 0n, closingAt: 0n }),
      rateBp: async () => { await new Promise((r) => setTimeout(r, 30)); return 0; }, // as long as a chain takes to answer
      redeemed: async () => { slipReads++; return state.redeemed; },
    },
  });
  const url = await seat.listen();
  const x = Buffer.from(toBytes(new Float64Array(TOY.hidden))).toString('base64');
  const call = async (micro?: bigint) => {
    const headers: Record<string, string> = { 'x-quorum-tab': tab.toBase58() };
    if (micro !== undefined) headers['x-quorum-voucher'] = encodeVoucher(signVoucher(signer(session.secretKey), tab, node, micro, usageHash(tab, node, micro)));
    const res = await fetch(`${url}/v1/call`, { method: 'POST', headers, body: JSON.stringify({ seats: [0], x }) });
    return { status: res.status, body: (await res.json()) as { error?: string; calls?: string } };
  };
  return { seat, call, reads: () => slipReads, state };
}

test('a seat stops at the end of the deposit, even with credit left and a voucher for more', async () => {
  const s = await serve({ deposit: 5n, paid: 0n, redeemed: 0n });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await s.call()).status, 200);
    assert.equal(s.reads(), 0, 'the slip is not read while the deposit covers the work');
    const spent = await s.call(50n);
    assert.equal(spent.status, 402);
    assert.match(spent.body.error!, /deposit is used up/);
    assert.equal(spent.body.calls, '5', 'the refused call was not counted');
  } finally {
    await s.seat.close();
  }
});

test('money this seat already redeemed does not count against what is left, and a top-up reopens the tab', async () => {
  const s = await serve({ deposit: 5n, paid: 0n, redeemed: 0n });
  try {
    for (let i = 0; i < 4; i++) await s.call();
    Object.assign(s.state, { paid: 4n, redeemed: 4n });
    assert.equal((await s.call()).status, 200, 'one unit is still in the vault');
    assert.equal((await s.call()).status, 402);
    s.state.deposit = 6n;
    assert.equal((await s.call()).status, 200);
  } finally {
    await s.seat.close();
  }
});

test('what another seat was paid out of the same tab is gone for this one', async () => {
  const s = await serve({ deposit: 5n, paid: 3n, redeemed: 0n });
  try {
    assert.equal((await s.call()).status, 200);
    assert.equal((await s.call()).status, 200);
    assert.equal((await s.call()).status, 402);
  } finally {
    await s.seat.close();
  }
});

test('first calls that arrive together are all counted', async () => {
  const s = await serve({ deposit: 100n, paid: 0n, redeemed: 0n });
  try {
    const first = await Promise.all(Array.from({ length: 8 }, () => s.call()));
    assert.ok(first.every((r) => r.status === 200));
    assert.equal((await s.call()).body.calls, '9');
  } finally {
    await s.seat.close();
  }
});
