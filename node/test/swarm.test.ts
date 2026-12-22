import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { verifyVoucher } from '../src/chain/voucher.ts';
import type { TabAccount } from '../src/chain/program.ts';
import { Seat, toyRuntime, type SeatChain } from '../src/seat/server.ts';
import { Swarm, type Replica } from '../src/floor/swarm.ts';
import { TOY, encode, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';

const PRICE = 2_000_000_000n;
const CREDIT = 200_000n;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

async function chamber(lie: Set<string>, rateBp = 0) {
  const session = Keypair.generate();
  const tab = Keypair.generate().publicKey;
  const tabAccount: TabAccount = { payer: Keypair.generate().publicKey, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n };
  const chain: SeatChain = { tab: async (t) => (t.equals(tab) ? tabAccount : null), rateBp: async () => rateBp, redeemed: async () => 0n };
  const dir = mkdtempSync(join(tmpdir(), 'quorum-seat-'));
  const all = [...Array(seatCountOf(TOY)).keys()];
  const plan: [string, number[]][] = [
    ['north', all.filter((s) => s < 40)],
    ['south', all.filter((s) => s >= 40)],
    ['east', all.filter((s) => s % 2 === 0)],
  ];
  const seats: Seat[] = [];
  const replicas: Replica[] = [];
  for (const [label, held] of plan) {
    const node = Keypair.generate().publicKey;
    const seat = new Seat({ runtime: toyRuntime(TOY, held, lie.has(label)), node, chain, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(dir, `${label}.json`), });
    const endpoint = await seat.listen();
    seats.push(seat);
    replicas.push({ address: node, authority: Keypair.generate().publicKey, endpoint, seats: new Set(held), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n });
  }
  const events: string[] = [];
  const swarm = new Swarm({
    shape: TOY, floor: floorWeights(TOY), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp, creditMicro: CREDIT, replicas,
    crossCheck: 0.5, probation: 3, fetchExpert: async (s) => expertWeights(TOY, s), random: seeded(7), onEvent: (e) => events.push(e.kind),
  });
  return { swarm, seats, replicas, tab, session, events, close: () => Promise.all(seats.map((s) => s.close())) };
}

test('three machines give the same bits as one', async () => {
  const c = await chamber(new Set());
  try {
    const prompt = encode('quorum');
    const alone = await generate(floorWeights(TOY), prompt, 16, localExperts(TOY));
    const split = await c.swarm.generate(prompt, 16);
    assert.deepEqual(split.tokens, alone.tokens);
    assert.equal(fingerprint(split.traces), fingerprint(alone.traces));
    assert.equal(split.rewinds, 0);
    assert.ok(c.replicas.every((r) => r.calls > 0n), 'every seat holder did some of the work');
  } finally {
    await c.close();
  }
});

test('a seat that lies is caught, dropped, never paid, and the answer is still exact', async () => {
  const c = await chamber(new Set(['east']));
  try {
    const prompt = encode('quorum');
    const alone = await generate(floorWeights(TOY), prompt, 16, localExperts(TOY));
    const split = await c.swarm.generate(prompt, 16);
    assert.equal(fingerprint(split.traces), fingerprint(alone.traces));
    const east = c.replicas.find((r) => r.label === 'east')!;
    assert.match(east.bad ?? '', /wrong/);
    assert.ok(split.rewinds >= 1);
    assert.ok(c.events.includes('caught') && c.events.includes('rewind'));
    await c.swarm.settle();
    const eastSeat = c.seats[2];
    const ledger = [...eastSeat.ledgers.values()][0];
    assert.equal(ledger?.best ?? null, null, 'the liar never got a voucher');
  } finally {
    await c.close();
  }
});

test('seats run on credit and every voucher they hold is signed by the session key for them alone', async () => {
  const c = await chamber(new Set());
  try {
    await c.swarm.generate(encode('pay as you go'), 24);
    await c.swarm.settle();
    for (const [i, seat] of c.seats.entries()) {
      const l = seat.ledgers.get(c.tab.toBase58())!;
      assert.ok(l.best, `${c.replicas[i].label} holds a voucher`);
      assert.equal(l.best!.cumulative, seat.owed(l), 'paid in full at settle');
      assert.ok(verifyVoucher(c.session.publicKey, c.tab, c.replicas[i].address, l.best!));
      const other = c.replicas[(i + 1) % c.replicas.length].address;
      assert.ok(!verifyVoucher(c.session.publicKey, c.tab, other, l.best!));
    }
    assert.ok(c.events.filter((e) => e === 'voucher').length > c.seats.length, 'paid along the way, not only at the end');
  } finally {
    await c.close();
  }
});

test('the holder rate lowers what a tab owes', async () => {
  const full = await chamber(new Set());
  const rated = await chamber(new Set(), 3_500);
  try {
    await full.swarm.generate(encode('rate'), 8);
    await rated.swarm.generate(encode('rate'), 8);
    const owe = (c: typeof full) => c.replicas.reduce((a, r) => a + c.swarm.owed(r), 0n);
    const calls = (c: typeof full) => c.replicas.reduce((a, r) => a + r.calls, 0n);
    assert.equal(calls(full), calls(rated));
    assert.ok(owe(rated) * 10_000n <= owe(full) * 6_500n + 10_000n);
  } finally {
    await Promise.all([full.close(), rated.close()]);
  }
});
