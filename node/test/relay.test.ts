import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { WebSocket } from 'ws';
import { signer } from '../src/keys.ts';
import type { TabAccount } from '../src/chain/program.ts';
import { Seat, toyRuntime, type SeatChain } from '../src/seat/server.ts';
import { Swarm, type Replica } from '../src/floor/swarm.ts';
import { TOY, encode, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';
import { attach, attachMessage, pack, Relay, relayEndpoint, relayOf, unpack } from '../src/relay/relay.ts';

const PRICE = 2_000_000_000n;
const CREDIT = 200_000n;

test('three seats behind a relay give the same bits as one machine, and are paid by voucher', async () => {
  const relay = new Relay();
  const relayUrl = await relay.listen();
  const session = Keypair.generate();
  const tab = Keypair.generate().publicKey;
  const tabAccount: TabAccount = { payer: Keypair.generate().publicKey, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n };
  const chain: SeatChain = { tab: async (t) => (t.equals(tab) ? tabAccount : null), rateBp: async () => 0, redeemed: async () => 0n };
  const dir = mkdtempSync(join(tmpdir(), 'quorum-relay-'));
  const all = [...Array(seatCountOf(TOY)).keys()];
  const plan: [string, number[]][] = [['north', all.filter((s) => s < 40)], ['south', all.filter((s) => s >= 40)], ['east', all.filter((s) => s % 2 === 0)]];
  const seats: Seat[] = [];
  const links: ReturnType<typeof attach>[] = [];
  const replicas: Replica[] = [];
  try {
    for (const [label, held] of plan) {
      const node = Keypair.generate().publicKey;
      const key = Keypair.generate();
      const seat = new Seat({ runtime: toyRuntime(TOY, held), node, chain, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(dir, `${label}.json`) });
      const local = await seat.listen();
      const link = attach({ relay: relayUrl, local, key: key.publicKey, sign: signer(key.secretKey) });
      const endpoint = await link.ready;
      assert.equal(endpoint, relayEndpoint(relayUrl, key.publicKey));
      seats.push(seat);
      links.push(link);
      replicas.push({ address: node, authority: Keypair.generate().publicKey, endpoint, seats: new Set(held), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n });
    }
    assert.equal(relay.seats.size, 3);
    const swarm = new Swarm({
      shape: TOY, floor: floorWeights(TOY), tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: CREDIT, replicas,
      crossCheck: 0.5, probation: 3, fetchExpert: async (s) => expertWeights(TOY, s),
    });
    const prompt = encode('quorum');
    const alone = await generate(floorWeights(TOY), prompt, 16, localExperts(TOY));
    const split = await swarm.generate(prompt, 16);
    assert.deepEqual(split.tokens, alone.tokens);
    assert.equal(fingerprint(split.traces), fingerprint(alone.traces));
    assert.ok(replicas.every((r) => r.calls > 0n), 'every seat answered through the relay');
    await swarm.settle();
    for (const seat of seats) assert.ok(seat.ledgers.get(tab.toBase58())?.best, 'each seat holds a signed voucher that came through the relay');
    assert.ok(relay.forwarded > 0);
  } finally {
    links.forEach((l) => l.stop());
    await Promise.all(seats.map((s) => s.close()));
    await relay.close();
  }
});

test('the relay refuses a seat that cannot sign for its key, and answers 503 for a key with no seat', async () => {
  const relay = new Relay();
  const url = await relay.listen();
  try {
    const owner = Keypair.generate();
    const thief = Keypair.generate();
    const closed = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${url.replace('http', 'ws')}/v1/attach`);
      ws.on('message', (d) => {
        const f = JSON.parse(d.toString());
        if (f.t === 'challenge') ws.send(JSON.stringify({ t: 'hello', key: owner.publicKey.toBase58(), sig: Buffer.from(signer(thief.secretKey)(attachMessage(f.nonce))).toString('base64') }));
      });
      ws.on('close', (code) => resolve(code));
    });
    assert.equal(closed, 4001);
    assert.equal(relay.seats.size, 0);
    const res = await fetch(`${relayEndpoint(url, owner.publicKey)}/v1/seat`);
    assert.equal(res.status, 503);
    assert.equal((await fetch(`${url}/k/not-a-key/v1/seat`)).status, 404);
  } finally {
    await relay.close();
  }
});

test('a newer connection for the same key takes over, and a seat that leaves fails its calls fast', async () => {
  const relay = new Relay({ timeoutMs: 2000 });
  const url = await relay.listen();
  const key = Keypair.generate();
  const { createServer } = await import('node:http');
  const local = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-quorum-echo': String(req.headers['x-quorum-tab'] ?? ''), 'set-cookie': 'no' });
    res.end(JSON.stringify({ path: req.url }));
  });
  await new Promise<void>((r) => local.listen(0, '127.0.0.1', () => r()));
  const port = (local.address() as { port: number }).port;
  const one = attach({ relay: url, local: `http://127.0.0.1:${port}`, key: key.publicKey, sign: signer(key.secretKey) });
  const two = attach({ relay: url, local: `http://127.0.0.1:${port}`, key: key.publicKey, sign: signer(key.secretKey) });
  try {
    await one.ready;
    const endpoint = await two.ready;
    assert.equal(relay.seats.size, 1);
    const res = await fetch(`${endpoint}/v1/call?x=1`, { method: 'POST', headers: { 'x-quorum-tab': 'T', cookie: 'secret' }, body: '{}' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { path: '/v1/call?x=1' });
    assert.equal(res.headers.get('x-quorum-echo'), 'T', 'protocol headers cross both ways');
    assert.equal(res.headers.get('set-cookie'), null, 'other headers do not');
  } finally {
    one.stop();
    two.stop();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await fetch(`${relayEndpoint(url, key.publicKey)}/v1/seat`)).status, 503, 'gone once the seat leaves');
    local.close();
    await relay.close();
  }
});

test('a relay endpoint names its relay and key, and nothing else is mistaken for one', () => {
  const key = Keypair.generate().publicKey;
  const other = Keypair.generate().publicKey;
  const e = relayEndpoint('https://relay.example.com/', key);
  assert.equal(e, `https://relay.example.com/k/${key.toBase58()}`);
  assert.ok(e.length <= 120, 'fits the program limit on endpoints');
  assert.equal(relayOf(e, key), 'https://relay.example.com');
  assert.equal(relayOf(e, other), null);
  assert.equal(relayOf('https://seat.example.com', key), null);
});

test('a call crosses as its own bytes, and an older seat or an older relay still gets the base64 it knows', async () => {
  const sent = Buffer.from(Array.from({ length: 197_000 }, (_, i) => (i * 131 + (i >> 8)) & 255));
  const { createServer } = await import('node:http');
  const local = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const b = Buffer.concat(parts);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-quorum-calls': String(b.length) });
      res.end(Buffer.from(b).reverse());
    });
  });
  await new Promise<void>((r) => local.listen(0, '127.0.0.1', () => r()));
  const at = `http://127.0.0.1:${(local.address() as { port: number }).port}`;
  const ask = async (endpoint: string) => {
    const res = await fetch(`${endpoint}/v1/call`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: sent });
    assert.equal(res.headers.get('x-quorum-calls'), String(sent.length));
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(sent).reverse()), 'every byte arrives, both ways');
  };
  const relay = new Relay();
  const url = await relay.listen();
  const key = Keypair.generate(), oldKey = Keypair.generate();
  const link = attach({ relay: url, local: at, key: key.publicKey, sign: signer(key.secretKey) });
  // What npm 0.1.4 does: says nothing about bytes, and reads text frames only.
  const old = new WebSocket(`${url.replace('http', 'ws')}/v1/attach`);
  let binaryToOld = 0;
  const oldReady = new Promise<void>((resolve) => old.on('message', async (d, binary) => {
    if (binary) return void binaryToOld++;
    const f = JSON.parse(d.toString());
    if (f.t === 'challenge') old.send(JSON.stringify({ t: 'hello', key: oldKey.publicKey.toBase58(), sig: Buffer.from(signer(oldKey.secretKey)(attachMessage(f.nonce))).toString('base64') }));
    else if (f.t === 'ready') resolve();
    else {
      const res = await fetch(`${at}${f.path}`, { method: f.method, headers: f.headers, body: Buffer.from(f.body, 'base64') });
      old.send(JSON.stringify({ t: 'res', id: f.id, status: res.status, headers: { 'content-type': 'application/octet-stream', 'x-quorum-calls': res.headers.get('x-quorum-calls') }, body: Buffer.from(await res.arrayBuffer()).toString('base64') }));
    }
  }));
  try {
    await ask(await link.ready);
    assert.equal(relay.seats.get(key.publicKey.toBase58())!.raw, true);
    await oldReady;
    await ask(relayEndpoint(url, oldKey.publicKey));
    assert.equal(relay.seats.get(oldKey.publicKey.toBase58())!.raw, false);
    assert.equal(binaryToOld, 0);

    // And the other way round: a new seat meeting a relay that never offers bytes must answer in text.
    const { WebSocketServer } = await import('ws');
    const before = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((r) => before.on('listening', () => r()));
    const answer = new Promise<{ binary: boolean; f: { status: number; body: string } }>((resolve) => before.on('connection', (ws) => {
      ws.send(JSON.stringify({ t: 'challenge', nonce: 'n' }));
      ws.on('message', (d, binary) => {
        const f = JSON.parse(d.toString());
        if (f.t === 'hello') {
          ws.send(JSON.stringify({ t: 'ready', path: `/k/${f.key}` }));
          ws.send(JSON.stringify({ t: 'req', id: 1, method: 'POST', path: '/v1/call', headers: {}, body: sent.toString('base64') }));
        } else resolve({ binary, f });
      });
    }));
    const k2 = Keypair.generate();
    const link2 = attach({ relay: `http://127.0.0.1:${(before.address() as { port: number }).port}`, local: at, key: k2.publicKey, sign: signer(k2.secretKey) });
    const got = await answer;
    link2.stop();
    before.close();
    assert.equal(got.binary, false);
    assert.equal(got.f.status, 200);
    assert.ok(Buffer.from(got.f.body, 'base64').equals(Buffer.from(sent).reverse()));
  } finally {
    link.stop();
    old.terminate();
    local.close();
    await relay.close();
  }
});

test('a frame that lies about its own length is refused, and the byte frame is the smaller one', () => {
  const body = Buffer.alloc(12_292 * 16, 7);
  const f = { t: 'res', id: 3, status: 200, headers: { 'content-type': 'application/octet-stream' } } as const;
  const bytes = pack(f, body, true) as Buffer, text = pack(f, body, false) as string;
  for (const [b, binary] of [[bytes, true], [Buffer.from(text), false]] as const) {
    const u = unpack(b, binary);
    assert.deepEqual(u.f, f);
    assert.ok(u.body.equals(body));
  }
  assert.ok(bytes.length < body.length + 200 && text.length > body.length * 1.33);
  const long = Buffer.from(bytes);
  long.writeUInt32LE(0xffffffff);
  assert.throws(() => unpack(long, true));
  assert.throws(() => unpack(Buffer.alloc(2), true));
});
