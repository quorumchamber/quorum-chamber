// A browser tab with seats of the live demo's model: the same bytes, the same fingerprints and the same answers as this
// package, down to the refusals, and nothing sits that the chain didn't list.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { quantBatch } from '../src/real/arena.ts';
import { MoeRuntime, moePrint, moeSeatBytes, moeVector, moeWire, packMoeSeat } from '../src/real/holder.ts';
import { TOY } from '../src/model/toy.ts';
import { Seat, type SeatChain } from '../src/seat/server.ts';
import { SeatPool, type Replica } from '../src/floor/pool.ts';
import { C, Random } from './random-moe.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { MoeSeats, packSeat, print, rootOf, seatBytes, tensorOf, partNames, OLMOE } = await site('moe.ts'), { loadMoe } = await site('moeLoad.ts'), { TabSeat, toySeats } = await site('tabSeat.ts');

const S = { name: C.name, hidden: C.hidden, inter: C.inter, layers: C.layers, experts: C.experts }, ALL = [...Array(C.layers * C.experts).keys()], source = new Random();
const parts = (seat: number): Promise<Uint8Array[]> => Promise.all((partNames as string[]).map((p) => source.read(tensorOf(S, seat, p))));
let leaves: Buffer[], prints: Buffer, root: Buffer;
before(async () => {
  leaves = await Promise.all(ALL.map(async (s) => moePrint(packMoeSeat(await parts(s), C))));
  prints = Buffer.concat(leaves); root = merkleTree(leaves).root;
});

/** The model's files, the way the page reads them. */
const files = (spoil?: number) => {
  let asked = 0;
  return {
    heard: (_: number) => {}, get asked() { return asked; },
    async find(name: string) { const e = await source.info(name); return { file: name, dtype: e.dtype, shape: e.shape, from: 0, to: e.end - 1 }; },
    async get(name: string) { asked++; const b = (await source.read(name)) as Uint8Array<ArrayBuffer>; if (spoil !== undefined) b[spoil] ^= 0x40; this.heard(b.length); return b; },
  };
};
const shelf = () => { const m = new Map<number, Uint8Array>(); return { m, get: async (s: number) => m.get(s) ?? null, put: async (s: number, b: Uint8Array) => { m.set(s, b); } }; };

test('a page packs a seat to the bytes this package packs, with the same fingerprint and root', async () => {
  assert.equal(seatBytes(S), moeSeatBytes(C));
  assert.equal(seatBytes(OLMOE), 6_324_224);
  for (const seat of [0, 17, 63]) {
    const raw = await parts(seat), there = packSeat(raw, S), here = packMoeSeat(raw, C);
    assert.deepEqual(Buffer.from(there), Buffer.from(here));
    assert.deepEqual(Buffer.from(await print(there)), leaves[seat]);
  }
  assert.deepEqual(Buffer.from(await rootOf(prints)), root);
  for (const n of [1, 2, 3, 5, 13]) assert.deepEqual(Buffer.from(await rootOf(prints.subarray(0, n * 32))), merkleTree(leaves.slice(0, n)).root, `${n} seats`);
  const flat = [new Uint8Array(C.inter * C.hidden * 2), new Uint8Array(C.inter * C.hidden * 2), new Uint8Array(C.inter * C.hidden * 2)];
  assert.deepEqual(Buffer.from(packSeat(flat, S)), Buffer.from(packMoeSeat(flat, C)), 'rows of nothing');
  assert.throws(() => packSeat([flat[0].subarray(2), flat[1], flat[2]], S), /a part of the seat is/);
});

test('a page reads what is missing, keeps it, and refuses weights or lists the chain does not know', async () => {
  const kept = shelf(), first = files(), said: string[] = [], go = (more = {}) => loadMoe(S, { seats: [5, 40], prints, root, from: files(), shelf: kept, ...more });
  const a = await go({ from: first, heard: (s: { seat: number; at: string; done: number; of: number }) => said.push(`${s.seat} ${s.at} ${s.done === s.of}`) });
  assert.deepEqual([a.seats, first.asked, [...kept.m.keys()]], [[5, 40], 6, [5, 40]]);
  assert.deepEqual([said[2], said[3], said.at(-1)], ['5 reading true', '5 ready true', '40 ready true']);
  const again = files();
  await go({ from: again });
  assert.equal(again.asked, 0);
  kept.m.get(5)![9] ^= 1;
  const mend = files();
  await go({ from: mend });
  assert.equal(mend.asked, 3, 'a spoiled copy is read again');
  await assert.rejects(go({ shelf: shelf(), from: files(1) }), /Seat 5 does not match its fingerprint/);
  await assert.rejects(go({ root: Buffer.alloc(32, 7) }), /not the one on chain/);
  await assert.rejects(go({ prints: prints.subarray(32) }), /not the one on chain/);
  await assert.rejects(go({ seats: [ALL.length] }), /no seat 64/);
  await assert.rejects(go({ shelf: shelf(), signal: AbortSignal.abort() }), /abort/i);
  const full = { get: async () => { throw new Error('blocked'); }, put: async () => { throw new Error('out of room'); } };
  assert.deepEqual((await go({ shelf: full })).seats, [5, 40]);
});

const node = Keypair.generate().publicKey, session = Keypair.generate(), tab = Keypair.generate().publicKey, PRICE = 2_000_000n;
const opened = { payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 10n ** 9n, paid: 0n, openedAt: 0n, closingAt: 0n };
const mine: SeatChain = { tab: async () => opened, rateBp: async () => 0, redeemed: async () => 0n };
const theirs = { tab: async () => ({ ...opened, payer: tab.toBytes(), sessionKey: session.publicKey.toBytes(), mint: PublicKey.default.toBytes() }), rateBp: async () => 0, redeemed: async () => 0n };
const pair = async (seats: number[]) => {
  const bytes = new Map(await Promise.all(seats.map(async (s) => [s, packMoeSeat(await parts(s), C)] as const))), tree = merkleTree(leaves);
  const runtime = await MoeRuntime.load({ c: C, root, seats, fetch: async (s) => ({ bytes: bytes.get(s)!, proof: tree.proof(s) }) });
  const here = new Seat({ runtime, node, chain: mine, pricePerMCalls: PRICE, creditMicro: 1_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-moe-')), 's.json') });
  const there = new TabSeat({ node: node.toBase58(), runtime: await loadMoe(S, { seats, prints, root, from: files(), shelf: shelf() }), pricePerMCalls: PRICE, reads: theirs, creditMicro: 1_000n });
  return { here, there };
};

test('a tab answers every request the way this package does: many vectors, odd ones and wrong ones', async () => {
  const { here, there } = await pair([2, 9, 33]), V = 8 + C.hidden * 2, wire = moeWire(C);
  let good = 0;
  const both = async (list: string, body: Uint8Array) => {
    const h = { 'x-quorum-tab': tab.toBase58(), 'content-type': 'application/octet-stream', 'x-quorum-seats': list };
    const [x, y] = await Promise.all([here.hear('POST', '/v1/call', h, () => Buffer.from(body)), there.hear('POST', '/v1/call', h, body)]);
    assert.equal(y.status, x.status, `${list}: ${Buffer.from(x.body).subarray(0, 200)} against ${Buffer.from(y.body).subarray(0, 200)}`);
    assert.deepEqual(y.headers, x.headers);
    assert.deepEqual(Buffer.from(y.body), Buffer.from(x.body), list);
    if (x.status === 200) good++;
    return x.status;
  };
  const [x, y] = await Promise.all([here.hear('GET', '/v1/seat', {}, () => Buffer.alloc(0)), there.hear('GET', '/v1/seat', {}, new Uint8Array(0))]);
  assert.deepEqual(JSON.parse(Buffer.from(y.body).toString()), JSON.parse(Buffer.from(x.body).toString()));
  const batch = quantBatch([0.5, -3, 1e-9, 400, 0].map((k) => Float64Array.from({ length: C.hidden }, (_, i) => Math.sin(i * 1.7 + k) * k)), C.hidden);
  const ask = (...groups: { seats: number[]; tok: number }[]) => new Uint8Array(wire.ask(groups.map((g) => ({ seats: g.seats, x: moeVector(batch, g.tok) }))).body);
  for (let tok = 0; tok < batch.t; tok++) for (const seats of [[2], [33, 9], [9, 2, 33]]) assert.equal(await both(seats.join(), ask({ seats, tok })), 200);
  assert.equal(await both('2,9;33;9,2', ask({ seats: [2, 9], tok: 0 }, { seats: [33], tok: 1 }, { seats: [9, 2], tok: 3 })), 200);
  const one = ask({ seats: [2], tok: 0 }), nan = one.slice(), wide = one.slice(), minus = one.slice();
  new DataView(nan.buffer).setFloat64(0, NaN, true); new DataView(minus.buffer).setFloat64(0, -1, true); new DataView(wide.buffer).setInt16(8, 2048, true);
  for (const [list, body] of [['2', nan], ['2', minus], ['2', wide], ['2', one.subarray(1)], ['2;9', one], ['2;;9', one], ['', one], ['3', one], ['2;3', new Uint8Array(V * 2)], ['2,x', one]] as [string, Uint8Array][]) assert.ok(await both(list, body) >= 400, list);
  assert.equal(good, 16);
  const count = (l: { calls: bigint }) => l.calls;
  assert.deepEqual([...there.ledgers.values()].map(count), [...here.ledgers.values()].map(count));
  await here.close();
});

test('a floor that looks again gets the same numbers from a tab and pays it for them', async () => {
  const { here, there } = await pair([2, 9, 33]), seats = new Set([2, 9, 33]);
  const { createServer } = await import('node:http');
  const front = createServer(async (q, r) => {
    const parts: Buffer[] = [];
    for await (const p of q) parts.push(p as Buffer);
    const a = await there.hear(q.method, q.url, q.headers, new Uint8Array(Buffer.concat(parts)));
    r.writeHead(a.status, a.headers).end(Buffer.from(a.body));
  });
  await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
  const replica: Replica = { address: node, authority: node, endpoint: `http://127.0.0.1:${(front.address() as { port: number }).port}`, seats, frontCount: 0, holdings: null, label: 'a tab', calls: 0n, paid: 0n };
  const pool = new SeatPool<MoeRuntime>({ wire: moeWire(C), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 1_000n, replicas: [replica] });
  const batch = quantBatch(Array.from({ length: 20 }, (_, k) => Float64Array.from({ length: C.hidden }, (_, i) => Math.cos(i * k + 1))), C.hidden), own = here['o'].runtime;
  const read = (seat: number, tok: number) => moeWire(C).read(Buffer.from(own.answer([seat], new Uint8Array(moeWire(C).ask([{ seats: [seat], x: moeVector(batch, tok) }]).body))!), 1)[0];
  const asks = [...seats].flatMap((seat) => Array.from({ length: batch.t }, (_, tok) => ({ seat, x: moeVector(batch, tok), known: read(seat, tok) })));
  const r = await pool.recheck(asks, async () => assert.fail('nobody was wrong'));
  assert.deepEqual([r.asked, r.same, r.caught], [60, 60, []]);
  await pool.settle();
  const [l] = [...there.ledgers.values()];
  assert.deepEqual([l.calls, l.best.cumulative], [60n, (60n * PRICE) / 1_000_000n]);
  pool.close(); front.closeAllConnections(); front.close(); await here.close();
});

test('the toy chamber still takes one vector a request in a tab', async () => {
  const seat = new TabSeat({ node: node.toBase58(), runtime: toySeats([3, 4]), pricePerMCalls: PRICE, reads: theirs }), h = { 'x-quorum-tab': tab.toBase58(), 'content-type': 'application/octet-stream', 'x-quorum-seats': '3;4' };
  const r = await seat.hear('POST', '/v1/call', h, new Uint8Array(TOY.hidden * 16));
  assert.deepEqual([r.status, JSON.parse(Buffer.from(r.body).toString()).error], [400, 'one vector a request, please']);
  assert.ok(new MoeSeats(S).seats.length === 0);
});
