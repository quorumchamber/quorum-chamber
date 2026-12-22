import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { ranges, seatsReport, type SeatsReport } from '../src/seat/report.ts';

const U = 1_000_000n, NOW = 1_800_000_000;
const base = (over: Partial<SeatsReport> = {}, node: Partial<SeatsReport['node']> = {}): SeatsReport => ({
  wallet: 'W', model: 'toy-moe-80', seats: [0, 1, 2, 3, 4, 5, 6, 7], decimals: 6, held: 8_000n * U, keyLamports: 5_000_000, reachable: true, now: NOW,
  cfg: { seatUnit: 1_000n * U, frontMin: 1_000_000n * U },
  node: { nodeKey: Keypair.generate().publicKey, endpoint: 'https://x', seatCount: 8, frontCount: 0, settled: 0n, redeems: 0n, lastSettledAt: 0n, ...node },
  ...over,
});
const get = (r: SeatsReport, k: string) => seatsReport(r).find((l) => l.startsWith(k))!;

test('ranges read the way --seats is written', () => {
  assert.equal(ranges([0, 1, 2, 5, 7, 8]), '0-2, 5, 7-8');
  assert.equal(ranges([4]), '4');
  assert.equal(ranges([]), '');
});

test('a backed wallet is seated, and one short by a fraction of a token is not', () => {
  assert.match(get(base(), 'seated'), /yes/);
  const short = base({ held: 8_000n * U - 1n });
  assert.match(get(short, 'wallet'), /holds 7,999 tokens, room for 7 seats/);
  assert.match(get(short, 'seated'), /no: these seats need 8,000 tokens/);
});

test('the front bench asks for its own minimum', () => {
  assert.match(get(base({}, { frontCount: 2 }), 'seated'), /no: these seats need 1,000,000 tokens/);
  assert.match(get(base({ held: 1_000_000n * U }, { frontCount: 2 }), 'seated'), /yes/);
});

test('payouts are only claimed once there are some', () => {
  assert.match(get(base(), 'paid'), /\$0 so far/);
  assert.match(get(base({}, { settled: 1_060_000n, redeems: 1n, lastSettledAt: BigInt(NOW - 300) }), 'paid'), /\$1\.06 in 1 payout, the last one 5 min ago/);
  assert.match(get(base({}, { settled: 3n, redeems: 2n, lastSettledAt: BigInt(NOW - 7200) }), 'paid'), /\$0\.000003 in 2 payouts, the last one 2 h ago/);
});

test('an unreachable machine and an empty node key both say what to do', () => {
  assert.match(get(base({ reachable: false }), 'reachable'), /no: is the node running on it/);
  assert.match(get(base({ keyLamports: 0 }), 'node key'), /0\.0000 SOL for payout fees: send it a little/);
});

test('before the network token is set, holdings are not mentioned', () => {
  assert.ok(!seatsReport(base({ held: null })).some((l) => /^(wallet|seated)/.test(l)));
});
