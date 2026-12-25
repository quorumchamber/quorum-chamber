// A browser tab with seats of a small GLM: the same bytes, fingerprints and answers as this package's own machine, through
// every kernel a browser may pick, and nothing sits that the chain didn't list.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { widen } from '../src/glm/checkpoint.ts';
import { FLASH_FLOOR, expertOf } from '../src/glm/floor.ts';
import { packExpert, seatBytes, type ExpertShape } from '../src/glm/q4.ts';
import { GlmRuntime, encodeInput, vectorBytes } from '../src/glm/runtime.ts';
import { glmWire } from '../src/glm/live.ts';

import { signer } from '../src/keys.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { SeatPool, type Replica } from '../src/floor/pool.ts';
import { Seat, type SeatChain } from '../src/seat/server.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { FLASH, GlmSeats, glmPrint, glmReadBytes, glmSeatBytes, loadGlm } = await site('glmTab.ts'), { rootOf } = await site('moe.ts'), { TabSeat } = await site('tabSeat.ts'), { runnable } = await site('trial.ts');

const S = { name: 'a small GLM', hidden: 256, inter: 192, first: 1, layers: 2, experts: 4 }, E: ExpertShape = { hidden: S.hidden, inter: S.inter, first: S.first, per: S.experts, layers: S.layers };
/** Half-width floats out of a seed, as the published files have them. */
const made = (seed: number, n: number) => {
  const out = new Uint8Array(n * 2), v = new DataView(out.buffer), f = new DataView(new ArrayBuffer(4));
  let s = seed * 7919 + 13;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; f.setFloat32(0, ((s >>> 8) / 2 ** 23 - 1) * (i % 97 === 0 ? 0.4 : 0.03)); v.setUint16(i * 2, f.getUint16(0), true); }
  return out;
};
const name = (s: typeof S, seat: number, part: string) => `model.layers.${s.first + Math.floor(seat / s.experts)}.mlp.experts.${seat % s.experts}.${part}.weight`;
const PARTS = ['gate_proj', 'up_proj', 'down_proj'];
const files = (s: typeof S, spoil?: number) => {
  let asked = 0;
  const all = new Map(Array.from({ length: s.layers * s.experts }, (_, seat) => PARTS.map((p, k) => [name(s, seat, p), { seed: seat * 3 + k, shape: p === 'down_proj' ? [s.hidden, s.inter] : [s.inter, s.hidden] }] as const)).flat());
  return {
    heard: (_: number) => {}, get asked() { return asked; },
    async find(n: string) { const e = all.get(n); if (!e) throw new Error(`the model has no ${n}`); return { file: n, dtype: 'BF16', shape: e.shape, from: 0, to: e.shape[0] * e.shape[1] * 2 - 1 }; },
    async get(n: string) { asked++; const e = all.get(n)!, b = made(e.seed, e.shape[0] * e.shape[1]); if (spoil !== undefined) b[spoil] ^= 0x40; this.heard(b.length); return b; },
  };
};
const packedHere = (s: typeof S, seat: number, e: ExpertShape) => { const [g, u, d] = PARTS.map((_, k) => widen(made(seat * 3 + k, s.hidden * s.inter))); return packExpert(g, u, d, e); };
const shelf = () => { const m = new Map<number, Uint8Array>(); return { m, get: async (s: number) => m.get(s) ?? null, put: async (s: number, b: Uint8Array) => { m.set(s, b); } }; };
const ALL = [...Array(S.layers * S.experts).keys()], vec = (k: number, n = S.hidden) => encodeInput(Float64Array.from({ length: n }, (_, i) => Math.sin(i * 1.7 + k) * k));
let blobs: Buffer[], leaves: Buffer[], prints: Buffer, tree: ReturnType<typeof merkleTree>;
before(() => { blobs = ALL.map((s) => packedHere(S, s, E)); leaves = blobs.map((b, s) => leafHash(s, b)); prints = Buffer.concat(leaves); tree = merkleTree(leaves); });

test('GLM-4.7-Flash has the shape, the seat and the list the floor and the chain have', async () => {
  const e = expertOf(FLASH_FLOOR);
  assert.deepEqual([FLASH.hidden, FLASH.inter, FLASH.first, FLASH.layers, FLASH.experts], [e.hidden, e.inter, e.first, e.layers, e.per]);
  assert.deepEqual([glmSeatBytes(FLASH), glmReadBytes(FLASH)], [seatBytes(e), 18_874_368]);
  const { readFileSync } = await import('node:fs'), read = (p: string) => readFileSync(new URL(p, import.meta.url));
  const list = read('../../web/public/glm-4.7-flash.prints'), root = Buffer.from(await rootOf(list)).toString('hex');
  assert.deepEqual([list.length / 32, root], [2944, JSON.parse(read('../../docs/glm-flash/weights-root.json').toString()).root]);
});

test('a page reads and packs a seat to this package\'s bytes, keeps it, and refuses what the chain does not list', async () => {
  const kept = shelf(), first = files(S), go = (more = {}) => loadGlm(S, { seats: [1, 6], prints, root: tree.root, from: files(S), shelf: kept, ...more });
  const a = await go({ from: first });
  assert.deepEqual([a.seats, first.asked, a.name], [[1, 6], 6, S.name]);
  for (const s of [1, 6]) { assert.deepEqual(Buffer.from(kept.m.get(s)!), blobs[s]); assert.deepEqual(Buffer.from(await glmPrint(s, blobs[s])), leaves[s]); }
  const again = files(S);
  await go({ from: again });
  assert.equal(again.asked, 0);
  await assert.rejects(go({ shelf: shelf(), from: files(S, 1) }), /Seat 1 does not match its fingerprint/);
  kept.m.set(6, kept.m.get(1)!);
  const mend = files(S);
  await go({ from: mend });
  assert.equal(mend.asked, 3, 'another seat\'s bytes are not this seat\'s');
  await assert.rejects(go({ root: Buffer.alloc(32, 7) }), /not the one on chain/);
  await assert.rejects(go({ seats: [8] }), /no seat 8/);
});

test('every kernel a browser may pick gives this package\'s answers to the byte, at the real size too', () => {
  const real = { ...FLASH, layers: 1, experts: 2 }, e = expertOf(FLASH_FLOOR);
  for (const [s, shape, seats] of [[S, E, [0, 5, 7]], [real, e, [1]]] as [typeof S, ExpertShape, number[]][]) {
    const here = new GlmRuntime('x', shape), bytes = seats.map((k) => packedHere(s, k, shape));
    seats.forEach((k, i) => here.sit(k, bytes[i]));
    for (const runs of [undefined, ...runnable()]) {
      const there = new GlmSeats(s, runs);
      seats.forEach((k, i) => there.sit(k, bytes[i]));
      for (const k of [0, 1e-9, 0.5, -3, 400]) { const x = vec(k, s.hidden); assert.deepEqual(Buffer.from(there.answer(seats, x)!), Buffer.from(here.answer(seats, x)!), `${runs} ${k}`); }
      assert.deepEqual([there.vector, there.expects], [vectorBytes(s.hidden), here.expects]);
    }
  }
});

const node = Keypair.generate().publicKey, session = Keypair.generate(), tab = Keypair.generate().publicKey, PRICE = 2_000_000n;
const opened = { payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 10n ** 9n, paid: 0n, openedAt: 0n, closingAt: 0n };
const mine: SeatChain = { tab: async () => opened, rateBp: async () => 0, redeemed: async () => 0n };
const theirs = { tab: async () => ({ ...opened, payer: tab.toBytes(), sessionKey: session.publicKey.toBytes(), mint: PublicKey.default.toBytes() }), rateBp: async () => 0, redeemed: async () => 0n };

test('a tab answers a floor the way this package\'s seat does, refusals too, and is paid for it', async () => {
  const seats = [1, 2, 6], runtime = await GlmRuntime.load({ name: S.name, root: tree.root, seats, shape: E, fetch: async (s) => ({ bytes: blobs[s], proof: tree.proof(s) }) });
  const here = new Seat({ runtime, node, chain: mine, pricePerMCalls: PRICE, creditMicro: 1_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-glm-')), 's.json') });
  const there = new TabSeat({ node: node.toBase58(), runtime: await loadGlm(S, { seats, prints, root: tree.root, from: files(S), shelf: shelf() }), pricePerMCalls: PRICE, reads: theirs, creditMicro: 1_000n });
  let good = 0;
  const both = async (list: string, body: Uint8Array) => {
    const h = { 'x-quorum-tab': tab.toBase58(), 'content-type': 'application/octet-stream', 'x-quorum-seats': list }, [x, y] = await Promise.all([here.hear('POST', '/v1/call', h, () => Buffer.from(body)), there.hear('POST', '/v1/call', h, body)]);
    assert.equal(y.status, x.status, list); assert.deepEqual(y.headers, x.headers); assert.deepEqual(Buffer.from(y.body), Buffer.from(x.body), list);
    if (x.status === 200) good++;
  };
  const one = vec(3), nan = one.slice(), wide = one.slice(), minus = one.slice(), two = new Uint8Array([...one, ...vec(-7)]);
  new DataView(nan.buffer).setFloat32(0, NaN, true); new DataView(minus.buffer).setFloat32(0, -1, true); new DataView(wide.buffer).setInt16(8, 2048, true);
  for (const [list, body] of [['1', one], ['6,2', one], ['1,6;2', two], ['1', nan], ['1', minus], ['1', wide], ['1', one.subarray(1)], ['3', one], ['1,x', one]] as [string, Uint8Array][]) await both(list, body);
  assert.equal(good, 3);
  await here.close();

  const { createServer } = await import('node:http'), tab2 = new TabSeat({ node: node.toBase58(), runtime: await loadGlm(S, { seats, prints, root: tree.root, from: files(S), shelf: shelf() }), pricePerMCalls: PRICE, reads: theirs, creditMicro: 1_000n });
  const front = createServer(async (q, r) => { const b: Buffer[] = []; for await (const p of q) b.push(p as Buffer); const a = await tab2.hear(q.method, q.url, q.headers, new Uint8Array(Buffer.concat(b))); r.writeHead(a.status, a.headers).end(Buffer.from(a.body)); });
  await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
  const replica: Replica = { address: node, authority: node, endpoint: `http://127.0.0.1:${(front.address() as { port: number }).port}`, seats: new Set(seats), frontCount: 0, holdings: null, label: 'a tab', calls: 0n, paid: 0n };
  const wire = glmWire(S.hidden), pool = new SeatPool<GlmRuntime>({ wire, tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 1_000n, replicas: [replica] });
  const asks = seats.flatMap((seat) => [1, 2, 3].map((k) => { const x = Float64Array.from({ length: S.hidden }, (_, i) => Math.cos(i * k + 1)); return { seat, x, known: wire.read(Buffer.from(runtime.answer([seat], encodeInput(x))!), 1)[0] }; }));
  const r = await pool.recheck(asks, async () => assert.fail('nobody was wrong'));
  assert.deepEqual([r.asked, r.same, r.caught], [9, 9, []]);
  await pool.settle();
  const [l] = [...tab2.ledgers.values()];
  assert.deepEqual([l.calls, l.best.cumulative], [9n, (9n * PRICE) / 1_000_000n]);
  pool.close(); front.closeAllConnections(); front.close();
});
