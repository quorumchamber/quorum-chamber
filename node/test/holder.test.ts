// The live demo's model on holders' machines: their seats are the demo's own bytes, and a second look at the demo's answers
// pays an honest holder, lets a lying one go and never changes a word.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { encodeVoucher, signVoucher, usageHash } from '../src/chain/voucher.ts';
import { recallCalls } from '../src/floor/carry.ts';
import { SeatPool, type Replica } from '../src/floor/pool.ts';
import { signer } from '../src/keys.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { Chamber, type Machine } from '../src/real/chamber.ts';
import { MoeRuntime, moeSeatBytes, moeSeats, moeVector, moeWire } from '../src/real/holder.ts';
import { LocalExperts, expertLeaf, generate, loadFloor, seatCount } from '../src/real/moe.ts';
import { SecondLook } from '../src/real/second.ts';
import { getReady, openSeats, type OpenOptions } from '../src/seat/open.ts';
import { Seat, type Runtime } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';
import { C, Random } from './random-moe.ts';

const ALL = [...Array(seatCount(C)).keys()], PRICE = 2_000_000n, source = new Random(), temp = () => mkdtempSync(join(tmpdir(), 'quorum-holder-'));
let a: Arena, demo: LocalExperts, floor: Awaited<ReturnType<typeof loadFloor>>, prints: Buffer, root: Buffer, site: Awaited<ReturnType<typeof serveFiles>>, model: OpenOptions['model'];
before(async () => {
  a = new Arena(); demo = new LocalExperts(a, C);
  await demo.load(source, ALL);
  floor = await loadFloor(a, source, C);
  const leaves = ALL.map((s) => expertLeaf(a, demo.held.get(s)!));
  prints = Buffer.concat(leaves); root = merkleTree(leaves).root;
  site = await serveFiles({ '/prints': prints });
  model = { name: C.name, weightsRoot: root, layers: C.layers, denseLayers: 0, experts: C.experts, expertBytes: moeSeatBytes(C) };
});
after(() => site.close());

const sit = (seats: number[], more: Partial<OpenOptions> = {}) => openSeats({ model, seats, dir: temp(), memory: 1e9, printsUrl: `${site.base}/prints`, demo: { c: C, source }, ...more });

test('a holder packs the same bytes the demo runs, and answers with the same numbers', async () => {
  const dir = temp(), log: string[] = [], rt = await sit([9, 40, 63], { dir, log: (l) => log.push(l) });
  assert.deepEqual([rt.name, rt.seats, rt.vector], [C.name, [9, 40, 63], 8 + C.hidden * 2]);
  assert.deepEqual(readdirSync(dir).sort(), ['40.q8', '63.q8', '9.q8', 'prints']);
  const xs = [0.5, -3, 1e-9].map((k) => Float64Array.from({ length: C.hidden }, (_, i) => Math.sin(i * 1.7 + k) * k)), x = quantBatch([...xs, new Float64Array(C.hidden)], C.hidden), wire = moeWire(C);
  for (const seat of rt.seats) for (let tok = 0; tok < x.t; tok++) {
    const [there] = wire.read(Buffer.from(rt.answer([seat], new Uint8Array(wire.ask([{ seats: [seat], x: moeVector(x, tok) }]).body))!), 1), [here] = demo.answer(x, [{ seat, tok }]);
    assert.deepEqual(there, Float64Array.from(here));
  }
  log.length = 0;
  await sit([9, 40, 63], { dir, log: (l) => log.push(l), demo: { c: C, source: { ...source, read: async () => assert.fail('read again') } as unknown as Random } });
  assert.match(log[0], /seat 9: already here, matches the chain/);
});

test('what was asked for ahead is used once, and asked for again when it didn’t come', async () => {
  const dir = temp(), reads: string[] = [], counted = { label: 'fake', read: (name: string) => { reads.push(name); return source.read(name); } } as unknown as Random, demo = { c: C, source: counted }, printsUrl = `${site.base}/prints`;
  const ready = getReady({ dir, printsUrl, demo });
  assert.equal(reads.length, 0, 'no weights before a seat is taken');
  getReady({ dir, printsUrl, demo }, ready, 9);
  assert.equal(reads.length, 3);
  const rt = await openSeats({ model, seats: [9, 40], dir, memory: 1e9, printsUrl: 'http://127.0.0.1:1/never', demo, ready });
  assert.deepEqual([rt.seats, reads.length], [[9, 40], 6]);
  assert.deepEqual(getReady({ dir, printsUrl, demo }, {}, 9), {}, 'both are on disk now');
  const late = temp(), away = () => { const p = Promise.reject<never>(new Error('away')); p.catch(() => {}); return p; }, bad = { list: away(), first: { seat: 9, weights: away() } };
  assert.deepEqual((await openSeats({ model, seats: [9], dir: late, memory: 1e9, printsUrl, demo, ready: bad })).seats, [9]);
});

test('a spoiled seat on disk is packed again, and weights that are not the ones on chain never sit', async () => {
  const dir = temp();
  await sit([5], { dir });
  const file = join(dir, '5.q8'), good = readFileSync(file), bad = Buffer.from(good);
  bad[100] ^= 1; writeFileSync(file, bad);
  await sit([5], { dir });
  assert.deepEqual(readFileSync(file), good);
  await assert.rejects(sit([5], { model: { ...model, weightsRoot: Buffer.alloc(32, 7) } }), /does not add up to the root on chain/);
  await assert.rejects(MoeRuntime.load({ c: C, root, seats: [5], fetch: async () => ({ bytes: bad, proof: merkleTree(ALL.map((s) => prints.subarray(s * 32, s * 32 + 32))).proof(5) }) }), /do not match the root/);
  await assert.rejects(sit([5], { memory: 1000 }), /1 seats take 1 MB of memory/);
});

test('a vector of the wrong size or with numbers no floor sends is refused', async () => {
  const rt = await sit([1]), v = new Uint8Array(rt.vector!);
  assert.equal(rt.answer([1], v.subarray(1)), null);
  new DataView(v.buffer).setFloat64(0, NaN, true);
  assert.equal(rt.answer([1], v), null);
  new DataView(v.buffer).setFloat64(0, 1, true); new DataView(v.buffer).setInt16(8, 2048, true);
  assert.equal(rt.answer([1], v), null);
});

/** A holder's machine on a tab that anybody here can read, and how the floor sees it. */
async function holder(runtime: Runtime, session: Keypair, tab: PublicKey, label: string) {
  const node = Keypair.generate().publicKey;
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 10n ** 9n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  const seat = new Seat({ runtime, node, chain, pricePerMCalls: PRICE, creditMicro: 100n, store: join(temp(), 's.json') });
  const replica: Replica = { address: node, authority: node, endpoint: await seat.listen(), seats: new Set(runtime.seats), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n };
  return { seat, replica };
}

/** The demo with every expert on its own machine, a conversation, and holders who look again. */
async function look(make: (session: Keypair, tab: PublicKey) => Promise<{ seat: Seat; replica: Replica }[]>, more: Partial<ConstructorParameters<typeof SecondLook<MoeRuntime>>[0]> = {}) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, holders = await make(session, tab), trouble: string[] = [];
  const pool = new SeatPool<MoeRuntime>({ wire: moeWire(C), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 100n, replicas: holders.map((h) => h.replica) });
  const second = new SecondLook({
    pool, share: 1, dailyMicro: 10n ** 9n, most: 10 ** 6, onTrouble: (l) => trouble.push(l),
    truth: async (seat, x) => Float64Array.from(demo.answer({ q: Int16Array.from(x.subarray(1)), scale: Float64Array.of(x[0]), t: 1, n: C.hidden }, [{ seat, tok: 0 }])[0]), ...more,
  });
  const chamber = new Chamber(C, [] as Machine[], demo, PRICE, 100n), o = { maxNew: 12, temperature: 0.7, topP: 0.9, seed: 'second' }, prompt = [0, 7, 3, 11];
  const alone = await generate(a, floor, prompt, demo.call, o);
  let held = 0;
  chamber.onAnswers = (x, jobs, outs) => { held += jobs.filter((j) => pool.holds(j.seat)).length; second.note(x, jobs, outs); };
  const watched = await generate(a, floor, prompt, chamber.call, o);
  await second.done();
  assert.equal(watched.fingerprint, alone.fingerprint);
  await pool.settle();
  pool.close();
  await Promise.all(holders.map((h) => h.seat.close()));
  return { second, holders, trouble, held };
}

test('holders look again at every call of a conversation, agree on all of them and hold the vouchers for it', async () => {
  const { second, holders, trouble, held } = await look(async (s, t) => [await holder(await sit(ALL.filter((i) => i % 2 === 0)), s, t, 'even'), await holder(await sit(ALL.filter((i) => i % 4 === 1)), s, t, 'some')]);
  assert.ok(held > 100);
  assert.equal(second.asked, held);
  assert.deepEqual([second.same, second.caught, trouble], [second.asked, 0, []]);
  const ledgers = holders.map((h) => [...h.seat.ledgers.values()][0]);
  assert.equal(ledgers.reduce((n, l) => n + l.calls, 0n), BigInt(second.asked));
  for (const l of ledgers) assert.equal(l.best!.cumulative, (l.calls * PRICE) / 1_000_000n);
});

test('a holder that changes one number is let go and never paid, and an honest one goes on', async () => {
  const lying = async () => { const rt = await sit(ALL); return Object.assign(Object.create(rt) as Runtime, { answer: (seats: number[], x: Uint8Array) => { const out = rt.answer(seats, x)!; out[1] ^= 1; return out; } }); };
  const { second, holders, trouble } = await look(async (s, t) => [await holder(await lying(), s, t, 'liar'), await holder(await sit(ALL), s, t, 'honest')]);
  const [liar, honest] = holders.map((h) => [...h.seat.ledgers.values()][0]);
  assert.equal(second.caught, 1);
  assert.match(trouble.join(), /liar answered seat \d+ wrong/);
  assert.ok(holders[0].replica.bad);
  assert.equal(liar.best, null);
  assert.equal(honest.best!.cumulative, (honest.calls * PRICE) / 1_000_000n);
});

test('when the demo itself was wrong, the holder keeps its seat', async () => {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, h = await holder(await sit([3]), session, tab, 'right');
  const pool = new SeatPool<MoeRuntime>({ wire: moeWire(C), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 100n, replicas: [h.replica] });
  const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, i) => i)], C.hidden), [out] = demo.answer(x, [{ seat: 3, tok: 0 }]), known = Float64Array.from(out);
  known[0] += 1;
  const r = await pool.recheck([{ seat: 3, x: moeVector(x, 0), known }], async () => Float64Array.from(out));
  assert.deepEqual([r.asked, r.same, r.ours, r.caught, h.replica.bad], [1, 0, [3], [], undefined]);
  pool.close(); await h.seat.close();
});

test('a holder that went away rests, and the day has an end', async () => {
  let gone = 0;
  const { second, trouble } = await look(async (s, t) => { const h = await holder(await sit(ALL), s, t, 'gone'); await h.seat.close(); gone++; return [h]; });
  assert.deepEqual([gone, second.asked, second.caught, trouble.length], [1, 0, 0, 1]);
  const day = await look(async (s, t) => [await holder(await sit(ALL), s, t, 'one')], { dailyMicro: 200n, now: () => 5 * 86_400_000 });
  assert.ok(day.second.today >= 200n && day.second.today < 200n + 2n * 64n, `${day.second.today}`);
  const dry = await look(async (s, t) => [await holder(await sit(ALL), s, t, 'one')], { limitMicro: () => 200n });
  assert.ok(dry.second.signed >= 200n && dry.second.signed < 200n + 2n * 64n, `the tab ran dry at ${dry.second.signed}`);
});

test('a restart does not start the day\'s money over', async () => {
  const DAY = 86_400_000, evening = 5 * DAY + DAY * 3 / 4, one = async (s: Keypair, t: PublicKey) => [await holder(await sit(ALL), s, t, 'one')];
  // 800 a day, and three quarters of it are over: 200 are left, whatever the process before this one paid out.
  const late = await look(one, { dailyMicro: 800n, midday: true, now: () => evening });
  assert.ok(late.second.today >= 200n && late.second.today < 200n + 2n * 64n, `${late.second.today}`);
  // Unless it is known to have paid more: then less is left, and the day's sum has both parts.
  const known = await look(one, { dailyMicro: 800n, midday: true, earlierMicro: 700n, now: () => evening });
  assert.ok(known.second.today >= 800n && known.second.today < 800n + 2n * 64n, `${known.second.today}`);
  const over = await look(one, { dailyMicro: 800n, earlierMicro: 800n, now: () => evening });
  assert.deepEqual([over.second.asked, over.second.spent], [0, true]);
  // At midnight all of it is there again.
  let now = evening;
  const fresh = new SecondLook({ pool: over.second.o.pool, share: 1, dailyMicro: 800n, midday: true, earlierMicro: 800n, now: () => now, truth: async () => assert.fail('nothing is asked') });
  assert.ok(fresh.spent);
  now = 6 * DAY;
  assert.deepEqual([fresh.today, fresh.spent], [0n, false]);
});

test('a machine that stopped answering counts as away until it answers, however often it is asked', async () => {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, h = await holder(await sit([3]), session, tab, 'tab'), there = h.replica.endpoint, trouble: string[] = [];
  const pool = new SeatPool<MoeRuntime>({ wire: moeWire(C), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 100n, replicas: [h.replica] });
  let now = 1_000_000;
  const second = new SecondLook({ pool, share: 1, dailyMicro: 10n ** 9n, now: () => now, onTrouble: (l) => trouble.push(l), truth: async () => assert.fail('they agree') });
  const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, i) => i)], C.hidden), outs = demo.answer(x, [{ seat: 3, tok: 0 }]).map((o) => o.slice());
  const ask = async (after: number) => { now += after; second.note(x, [{ seat: 3, tok: 0 }], outs); await second.done(); return [second.asked, second.quietMs(h.replica)]; };
  assert.deepEqual(await ask(0), [1, null]);
  h.replica.endpoint = 'http://127.0.0.1:9';
  assert.deepEqual(await ask(5_000), [1, 0]);
  assert.deepEqual(await ask(59_000), [1, 59_000], 'resting');
  assert.deepEqual(await ask(3_000), [1, 62_000], 'asked again, and still away');
  now += 3_600_000;
  assert.ok(!second.away(h.replica) && second.quietMs(h.replica) === 3_662_000);
  h.replica.endpoint = there;
  assert.deepEqual(await ask(0), [2, null], 'back with the first answer');
  assert.equal(trouble.length, 1, 'said once, not every minute');
  pool.close(); await h.seat.close();
});

test('a floor with no notes goes on from its own voucher, and from nobody else\'s', async () => {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, other = Keypair.generate(), node = Keypair.generate().publicKey, owed = (_: Replica, calls: bigint) => (calls * 300_000n) / 1_000_000n;
  const voucher = (key: Keypair, calls: bigint, to = node) => encodeVoucher(signVoucher(signer(key.secretKey), tab, to, owed({} as Replica, calls), usageHash(tab, to, calls)));
  const start = async (answer: unknown) => {
    const back = await serveFiles({ '/v1/pay': Buffer.from(JSON.stringify(answer)) });
    const r: Replica = { address: node, authority: node, endpoint: back.base, seats: new Set([1]), frontCount: 0, holdings: null, label: 'x', calls: 99n, paid: 99n };
    await recallCalls([r], tab, session.publicKey, owed);
    await back.close();
    return [r.calls, r.paid];
  };
  assert.deepEqual(await start({ voucher: voucher(session, 12_345n) }), [12_345n, 3_703n], 'several counts come to the same amount, and the hash says which');
  assert.deepEqual(await start({ voucher: voucher(other, 12_345n) }), [0n, 0n], 'signed by another key');
  assert.deepEqual(await start({ voucher: voucher(session, 12_345n, other.publicKey) }), [0n, 0n], 'signed for another node');
  assert.deepEqual(await start({ voucher: null }), [0n, 0n]);
  assert.deepEqual(await start({ voucher: 'x.y.z' }), [0n, 0n]);
});
