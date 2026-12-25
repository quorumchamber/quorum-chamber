// The open line between a floor and a seat: the same answers and the same bill as plain requests, seats that do not know
// lines still work, and a line that breaks fails its calls at once and comes back.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { WebSocket } from 'ws';
import { Line, acceptLines, type Reply } from '../src/line.ts';
import { quantBatch } from '../src/real/arena.ts';
import { Chamber, discoverMachines } from '../src/real/chamber.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import { encodeCall } from '../src/real/wire.ts';
import { network } from './network.ts';
import { C, Random } from './random-moe.ts';

const never = async (): Promise<Reply> => assert.fail('went out as a plain request');
const open = (s: Server, port = 0) => new Promise<string>((r) => s.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const text = (r: Reply) => r.body.toString();

test('a seat answers a line exactly as it answers a request, refusals included', async () => {
  const make = () => new RealSeat({ c: C, seats: bandSeats(C, 0, 2), source: new Random(), label: 'm', pricePerMCalls: 1_000_000n, creditMicro: 6n });
  const [a, b] = [make(), make()];
  await Promise.all([a.load(), b.load()]);
  const [ua, ub] = await Promise.all([a.listen(), b.listen()]), tab = Keypair.generate().publicKey.toBase58(), line = new Line(ua, tab, 5000, never);
  const x = quantBatch([0, 1, 2].map((k) => Float64Array.from({ length: C.hidden }, (_, i) => Math.sin(i + k))), C.hidden);
  const calls: [string | undefined, Uint8Array][] = [
    [undefined, encodeCall(0, x, [{ seat: 0, tok: 0 }, { seat: 3, tok: 2 }])], [undefined, encodeCall(1, x, [{ seat: 17, tok: 1 }])],
    [undefined, encodeCall(0, x, [{ seat: 12, tok: 0 }])], ['not a voucher', encodeCall(0, x, [{ seat: 1, tok: 0 }])], [undefined, new Uint8Array(9)],
    [undefined, encodeCall(0, x, [0, 1, 2, 3].map((seat) => ({ seat, tok: 1 })))],
  ];
  const seen: number[] = [];
  for (const [voucher, body] of calls) {
    const l = await line.send(voucher, body);
    const h = await fetch(`${ub}/v1/experts`, { method: 'POST', headers: { 'x-quorum-tab': tab, ...(voucher ? { 'x-quorum-voucher': voucher } : {}) }, body: Buffer.from(body) });
    assert.equal(l.status, h.status);
    assert.deepEqual(l.body, Buffer.from(await h.arrayBuffer()));
    seen.push(l.status);
  }
  assert.deepEqual(seen, [200, 200, 409, 400, 400, 402]);
  assert.equal(a.ledgers.get(tab)!.calls, 3n);
  assert.equal(a.ledgers.get(tab)!.calls, b.ledgers.get(tab)!.calls);
  assert.equal((await new Line(ua, 'nobody', 5000, never).send(undefined, calls[0][1])).status, 402);
  await Promise.all([a.close(), b.close()]);
});

test('many calls share a line and each gets its own answer, in any order', async () => {
  const s = createServer(), url = await open(s);
  const l = acceptLines(s, async (tab, v, b) => { await new Promise((r) => setTimeout(r, b[0] % 7)); return { status: 200, body: Buffer.from(`${tab} ${v ?? '-'} ${b[0]}`) }; });
  let lines = 0;
  s.on('upgrade', () => lines++);
  const line = new Line(url, 'T', 5000, never), n = [...Array(100).keys()];
  const got = await Promise.all(n.map((i) => line.send(i % 3 ? undefined : `v${i}`, Uint8Array.of(i))));
  assert.deepEqual(got.map(text), n.map((i) => `T ${i % 3 ? '-' : `v${i}`} ${i}`));
  assert.equal(lines, 1);
  l.close(); s.close();
});

test('a seat that does not know lines gets plain requests', async () => {
  let upgrades = 0;
  const s = createServer((q, r) => { if (q.headers.upgrade) upgrades++; r.writeHead(404).end(); }), url = await open(s), plain: string[] = [];
  const line = new Line(url, 'T', 5000, async (v, b) => { plain.push(`${v} ${b[0]}`); return { status: 200, body: Buffer.alloc(0) }; });
  for (const i of [1, 2, 3]) assert.equal((await line.send('v', Uint8Array.of(i))).status, 200);
  assert.deepEqual(plain, ['v 1', 'v 2', 'v 3']);
  assert.equal(upgrades, 1, 'asked once, not on every call');
  s.closeAllConnections(); s.close();
});

test('a line that breaks fails what was waiting at once, and the next call opens another', async () => {
  let there = 0, both = () => {};
  const arrived = new Promise<void>((r) => { both = r; });
  let s = createServer(), url = await open(s), l = acceptLines(s, () => { if (++there === 2) both(); return new Promise<Reply>(() => {}); });
  const line = new Line(url, 'T', 60_000, never), t0 = Date.now(), stuck = [1, 2].map((i) => line.send(undefined, Uint8Array.of(i)));
  void arrived.then(() => { l.close(); s.closeAllConnections(); s.close(); });
  for (const r of await Promise.allSettled(stuck)) assert.match(String((r as PromiseRejectedResult).reason), /hung up/);
  assert.ok(Date.now() - t0 < 3000);
  await assert.rejects(line.send(undefined, Uint8Array.of(3)), /ECONNREFUSED/);
  s = createServer(); l = acceptLines(s, (_t, _v, b) => ({ status: 200, body: Buffer.from(b) }));
  await open(s, Number(new URL(url).port));
  assert.deepEqual([...(await line.send(undefined, Uint8Array.of(4))).body], [4]);
  l.close(); s.close();
});

test('a seat that goes quiet is given up on, and junk or a wrong address ends the line', async () => {
  const s = createServer(), url = await open(s), l = acceptLines(s, () => new Promise<Reply>(() => {}));
  await assert.rejects(new Line(url, 'T', 300, never).send(undefined, Uint8Array.of(1)), /sent nothing for 0.3 s/);
  const ws = new WebSocket(`${url.replace('http', 'ws')}/v1/line?tab=T`);
  await new Promise((r) => ws.on('open', r));
  ws.send(Buffer.from([1, 0, 0, 0, 255, 255, 1]));
  await new Promise((r) => ws.on('close', r));
  const lost = new WebSocket(`${url.replace('http', 'ws')}/elsewhere`);
  assert.match(await new Promise<string>((r) => lost.on('error', (e) => r(e.message))), /404/);
  l.close(); s.close();
});

test('a line the network forgot costs nobody an answer', async () => {
  const s = createServer(), l = acceptLines(s, (_t, _v, b) => ({ status: 200, body: Buffer.from(b) })), net = await network(await open(s)), line = new Line(net.url, 'T', 5000, never);
  const ask = async (i: number) => [...(await line.send(undefined, Uint8Array.of(i))).body];
  assert.deepEqual(await ask(1), [1]);
  net.forget();
  assert.deepEqual(await Promise.all([ask(2), ask(3)]), [[2], [3]]);
  assert.equal(net.lines(), 2);
  net.close(); l.close(); s.close();
});

test('an idle line is pinged, and one that is gone is noticed before the next call', async () => {
  const s = createServer(), l = acceptLines(s, (_t, _v, b) => ({ status: 200, body: Buffer.from(b) })), net = await network(await open(s)), line = new Line(net.url, 'T', 5000, never, 20);
  const now = () => (line as unknown as { open: unknown }).open, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await line.send(undefined, Uint8Array.of(1));
  await wait(150);
  assert.ok(now(), 'pings are answered, so the line stays');
  assert.equal(net.lines(), 1);
  net.forget();
  await wait(150);
  assert.equal(now(), null);
  assert.deepEqual([...(await line.send(undefined, Uint8Array.of(2))).body], [2]);
  line.close(); net.close(); l.close(); s.close();
});

test('a floor knows how long the way to a machine is, and how long the machine takes', async () => {
  const seat = new RealSeat({ c: C, seats: bandSeats(C, 0, 1), source: new Random(), label: 'm', pricePerMCalls: 1n, creditMicro: 100n });
  await seat.load();
  const url = await seat.listen(), line = new Line(url, Keypair.generate().publicKey.toBase58(), 5000, never, 15), x = quantBatch([Float64Array.from({ length: C.hidden }, Math.sin)], C.hidden);
  assert.equal(line.trip, null);
  await line.send(undefined, encodeCall(0, x, [{ seat: 0, tok: 0 }]));
  for (let i = 0; i < 500 && line.trip === null; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(line.trip! > 0 && line.trip! < 1000);
  const [m] = await discoverMachines([url]), ch = new Chamber(C, [m], null, 1n, 100n), jobs = [{ seat: 0, tok: 0 }, { seat: 1, tok: 0 }];
  await ch.clock();
  await ch.call(0, x, jobs as never);
  await ch.clock();
  assert.equal(m.work!.asked, 2);
  assert.ok(m.work!.ms! >= 0);
  line.close(); ch.close();
  await seat.close();
});
