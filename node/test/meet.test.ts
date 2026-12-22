import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import type { ChainReader } from '../src/chain/reader.ts';
import { SeatPool, type Wire } from '../src/floor/pool.ts';
import { signer } from '../src/keys.ts';

const UNIT = 1_000_000_000n, key = () => Keypair.generate().publicKey;
type Holder = { address: PublicKey; authority: PublicKey; seats: number[]; endpoint: string; holds: bigint };
/** Just enough of a chain: nodes with seats, and what their wallets hold. */
const chain = (holders: Holder[]) => ({
  forget: () => {}, config: async () => ({ seatMint: key(), seatUnit: UNIT, frontMin: 0n }), model: async () => ({ front: Buffer.alloc(2) }),
  nodes: async () => holders.map((h) => { const seats = Buffer.alloc(2); h.seats.forEach((i) => { seats[i >> 3] |= 1 << (i & 7); }); return { address: h.address, node: { active: true, seatCount: h.seats.length, frontCount: 0, seats, authority: h.authority, endpoint: h.endpoint } }; }),
  balances: async (who: PublicKey[]) => who.map((w) => holders.find((h) => h.authority.equals(w))?.holds ?? 0n),
}) as unknown as ChainReader;
const holder = (seats: number[], holds = UNIT * 9n): Holder => ({ address: key(), authority: key(), seats, endpoint: 'http://a', holds });
const pool = () => new SeatPool<null>({ wire: {} as Wire<null>, tab: key(), sign: signer(Keypair.generate().secretKey), pricePerMCalls: 1n, rateBp: 0, creditMicro: 1n, replicas: [] });

test('a machine that sits down later is found, starts from its saved count, and one that stands up has no seats', async () => {
  const p = pool(), a = holder([1, 2]), b = holder([3]), fresh: string[][] = [], look = (hs: Holder[]) => p.meet(chain(hs), 1, (rs) => { fresh.push(rs.map((r) => r.address.toBase58())); rs.forEach((r) => { r.calls = 7n; }); });
  await look([a]);
  p.replicas[0].calls = 40n;
  await look([{ ...a, seats: [2, 5], endpoint: 'http://moved' }, b]);
  assert.deepEqual(fresh, [[a.address.toBase58()], [b.address.toBase58()]]);
  assert.deepEqual(p.replicas.map((r) => [[...r.seats], r.calls, r.endpoint, r.unseated]), [[[2, 5], 40n, 'http://moved', false], [[3], 7n, 'http://a', false]]);
  await look([b]);
  assert.deepEqual([...p.replicas[0].seats], []);
});

test('seats a wallet no longer holds enough for are not asked', async () => {
  const p = pool(), a = holder([1, 2, 3], UNIT * 3n);
  await p.meet(chain([a]), 1);
  assert.equal(p.replicas[0].unseated, false);
  await p.meet(chain([{ ...a, holds: UNIT * 3n - 1n }]), 1);
  assert.equal(p.replicas[0].unseated, true);
});
