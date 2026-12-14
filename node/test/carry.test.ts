import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { callCounts, resumeCalls } from '../src/floor/carry.ts';
import type { Replica } from '../src/floor/swarm.ts';
import { owedMicro } from '../src/pricing.ts';

const replica = (): Replica => ({
  address: Keypair.generate().publicKey, authority: Keypair.generate().publicKey, endpoint: 'http://127.0.0.1:1',
  seats: new Set([0]), frontCount: 0, holdings: null, label: 'n', calls: 0n, paid: 0n,
});
const owed = (r: Replica) => owedMicro(r.calls, 2_000n, 0);

test('a second ask on the same tab keeps counting from the first', () => {
  const a = replica();
  const b = replica();
  resumeCalls([a, b], undefined, owed);
  a.calls += 2_660n;
  const saved = callCounts([a, b], undefined);
  assert.deepEqual(saved, { [a.address.toBase58()]: '2660' });

  const again = { ...a, calls: 0n, paid: 0n };
  resumeCalls([again, b], saved, owed);
  assert.equal(again.calls, 2_660n);
  assert.equal(again.paid, owedMicro(2_660n, 2_000n, 0));
  again.calls += 2_730n;
  assert.equal(owed(again), owedMicro(5_390n, 2_000n, 0));
  assert.ok(owed(again) > owedMicro(2_730n, 2_000n, 0));
  assert.deepEqual(callCounts([again, b], saved), { [a.address.toBase58()]: '5390' });
});

test('counts for nodes not called this run are kept', () => {
  const a = replica();
  const other = Keypair.generate().publicKey.toBase58();
  resumeCalls([a], { [other]: '40' }, owed);
  a.calls += 10n;
  assert.deepEqual(callCounts([a], { [other]: '40' }), { [other]: '40', [a.address.toBase58()]: '10' });
});
