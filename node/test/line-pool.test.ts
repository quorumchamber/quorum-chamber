// The floor's pool on open lines: one line a machine, the same answers and the same bill as plain requests, through the
// relay as well, and with machines or relays that have never heard of lines.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { Swarm, type Replica } from '../src/floor/swarm.ts';
import { signer } from '../src/keys.ts';
import { Line, type Reply } from '../src/line.ts';
import { TOY, encode, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';
import { attach, Relay } from '../src/relay/relay.ts';
import { askHeaders, packAsk, unpackAsk } from '../src/seat/ask.ts';
import { Seat, toyRuntime, type Runtime } from '../src/seat/server.ts';

const PRICE = 2_000_000_000n, CREDIT = 200_000n, ALL = [...Array(seatCountOf(TOY)).keys()], PROMPT = encode('quorum');
const never = async (): Promise<Reply> => assert.fail('went out as a plain request');
const alone = generate(floorWeights(TOY), PROMPT, 16, localExperts(TOY));

function payer(deposit = 1_000_000_000_000n) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey;
  const chain = { tab: async (t: PublicKey) => (t.equals(tab) ? { payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit, paid: 0n, openedAt: 0n, closingAt: 0n } : null), rateBp: async () => 0, redeemed: async () => 0n };
  return { session, tab, chain };
}
const seat = (chain: ReturnType<typeof payer>['chain'], runtime: Runtime, creditMicro = CREDIT, node = Keypair.generate().publicKey) =>
  new Seat({ runtime, node, chain, pricePerMCalls: PRICE, creditMicro, store: join(mkdtempSync(join(tmpdir(), 'quorum-line-')), 's.json') });

/** What reached a server: plain requests by path, and lines. */
function watch(s: Server) {
  const seen = { requests: [] as string[], lines: 0 };
  s.on('request', (q) => seen.requests.push(q.url!));
  s.on('upgrade', (q) => { if (q.url!.includes('/v1/line')) seen.lines++; });
  return seen;
}
const inside = (o: unknown) => (o as { server: Server }).server;

async function talk(endpoints: { node: PublicKey; url: string; held: number[] }[], p: ReturnType<typeof payer>) {
  const replicas: Replica[] = endpoints.map((e, i) => ({ address: e.node, authority: e.node, endpoint: e.url, seats: new Set(e.held), frontCount: 0, holdings: null, label: `m${i}`, calls: 0n, paid: 0n }));
  const swarm = new Swarm({ shape: TOY, floor: floorWeights(TOY), tab: p.tab, sign: signer(p.session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: CREDIT, replicas });
  const said = await swarm.generate(PROMPT, 16), one = await alone;
  assert.deepEqual(said.tokens, one.tokens);
  assert.equal(fingerprint(said.traces), fingerprint(one.traces));
  return { swarm, replicas };
}

test('a seat answers an ask on a line exactly as in a request, refusals included', async () => {
  // Bytes in, bytes out: each answer is the seat's number over the vector it was given.
  const runtime: Runtime = { name: 'bytes', seats: [...Array(8).keys()], has: (s) => s < 8, expects: 'four bytes', vector: 4, answer: (s, x) => (x.length === 4 ? Buffer.concat(s.map((k) => Buffer.from(x.map((v) => v + k)))) : null) };
  const p = payer(20_000n), node = Keypair.generate().publicKey, [a, b] = [seat(p.chain, runtime, 12_000n, node), seat(p.chain, runtime, 12_000n, node)], [ua, ub] = await Promise.all([a.listen(), b.listen()]);
  const tab = p.tab.toBase58(), line = new Line(ua, tab, 5000, never), x = (...v: number[]) => Uint8Array.from(v), seen: number[] = [];
  const asks: [string | undefined, string | undefined, Uint8Array][] = [
    [undefined, '1,2', x(1, 2, 3, 4)], [undefined, '1;2,3', x(1, 2, 3, 4, 5, 6, 7, 8)], [undefined, '9', x(1, 2, 3, 4)], [undefined, '', x(1, 2, 3, 4)], [undefined, '1;2', x(1, 2, 3)], [undefined, '1', x(1)],
    ['junk', '1', x(1, 2, 3, 4)], [undefined, undefined, Buffer.from(JSON.stringify({ seats: [5], x: 'AQIDBA==' }))], [undefined, undefined, Buffer.from('{')], [undefined, '1', x(1, 2, 3, 4)],
  ];
  for (const [voucher, seats, body] of asks) {
    const l = await line.send(voucher, packAsk({ seats, body })), h = await fetch(`${ub}/v1/call`, { method: 'POST', headers: askHeaders(tab, voucher, seats || undefined), body: new Uint8Array(body) });
    if (seats !== '') assert.deepEqual(l, { status: h.status, body: Buffer.from(await h.arrayBuffer()) }, `${seats}`);
    seen.push(l.status);
  }
  assert.deepEqual(seen, [200, 200, 409, 400, 400, 400, 400, 200, 400, 402]);
  assert.equal(a.ledgers.get(tab)!.calls, 6n);
  assert.equal((await line.send(undefined, Buffer.of(9))).status, 400, 'half an ask');
  assert.equal((await line.send(undefined, packAsk({ seats: '1', body: new Uint8Array(300 * 1024) }))).status, 400, 'more than a request may carry');
  assert.equal((await new Line(ua, 'nobody', 5000, never).send(undefined, packAsk({ seats: '1', body: x(1, 2, 3, 4) }))).status, 402);
  await Promise.all([a.close(), b.close()]);
});

test('a sentence takes one line a machine and no request, and the bill is the same', async () => {
  const p = payer(), held = [ALL.filter((s) => s < 40), ALL.filter((s) => s >= 40)], seats = held.map((h) => seat(p.chain, toyRuntime(TOY, h)));
  const urls = await Promise.all(seats.map((s) => s.listen())), seen = seats.map((s) => watch(inside(s)));
  const { swarm, replicas } = await talk(urls.map((url, i) => ({ node: seats[i].o.node, url, held: held[i] })), p);
  assert.deepEqual(seen, [{ requests: [], lines: 1 }, { requests: [], lines: 1 }]);
  seats.forEach((s, i) => assert.equal(s.ledgers.get(p.tab.toBase58())!.calls, replicas[i].calls));
  assert.ok(replicas.every((r) => r.paid > 0n), 'vouchers went along the line');
  await swarm.settle();
  seats.forEach((s, i) => assert.equal(s.ledgers.get(p.tab.toBase58())!.best!.cumulative, swarm.owed(replicas[i])));
  swarm.close();
  await Promise.all(seats.map((s) => s.close()));
});

test('through the relay a floor keeps one line, and the seat behind it hears plain calls', async () => {
  const p = payer(), relay = new Relay(), ru = await relay.listen(), s = seat(p.chain, toyRuntime(TOY, ALL)), local = await s.listen(), key = Keypair.generate();
  const link = attach({ relay: ru, local, key: key.publicKey, sign: signer(key.secretKey) }), url = await link.ready, [out, home] = [watch(inside(relay)), watch(inside(s))];
  const { swarm, replicas } = await talk([{ node: s.o.node, url, held: ALL }], p);
  assert.deepEqual(out, { requests: [], lines: 1 });
  assert.ok(home.requests.length > 0 && home.requests.every((u) => u === '/v1/call') && home.lines === 0);
  assert.equal(s.ledgers.get(p.tab.toBase58())!.calls, replicas[0].calls);
  link.stop();
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(swarm.generate(PROMPT, 1), /m0: 503 that seat is not connected to this relay/);
  await Promise.all([s.close(), relay.close()]);
});

test('a relay that hangs up on lines gets requests, and a machine that moved gets a new line', async () => {
  const p = payer(), s = seat(p.chain, toyRuntime(TOY, ALL)), local = await s.listen(), seen = watch(inside(s));
  const old = createServer((q, r) => q.pipe(request(`${local}${q.url}`, { method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode!, a.headers); a.pipe(r); })));
  let hung = 0;
  old.on('upgrade', (_q, socket) => { hung++; socket.destroy(); });
  const url = await new Promise<string>((r) => old.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(old.address() as AddressInfo).port}`)));
  const { swarm, replicas } = await talk([{ node: s.o.node, url, held: ALL }], p);
  assert.equal(hung, 1, 'asked once, not on every call');
  const before = seen.requests.length;
  assert.ok(before > 0);
  replicas[0].endpoint = local;
  await swarm.generate(PROMPT, 2);
  assert.deepEqual([seen.requests.length, seen.lines], [before, 1]);
  swarm.close(); old.closeAllConnections(); old.close();
  await s.close();
});

test('an ask comes apart as it was put together', () => {
  for (const seats of [undefined, '5,9;5,12;7']) assert.deepEqual(unpackAsk(packAsk({ seats, body: Uint8Array.of(1, 2, 3) })), { seats, body: Buffer.of(1, 2, 3) });
  assert.throws(() => unpackAsk(Buffer.of(200, 0, 1)), /did not arrive whole/);
});
