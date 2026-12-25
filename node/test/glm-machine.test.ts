import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import type { ChainReader } from '../src/chain/reader.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import type { Words } from '../src/glm/chat.ts';
import { expertOf, type FloorShape } from '../src/glm/floor.ts';
import { FLASH_ROOT, openGlm as open, prepare, type MachineOptions } from '../src/glm/machine.ts';
import { openEarly } from '../src/http.ts';
import { bothWays, type Told } from '../devtools/glm-apart.ts';
import { take, type Take } from '../devtools/glm-take.ts';
import { makePrints } from '../src/glm/prints.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime } from '../src/glm/runtime.ts';
import { keyOf, meetShares, openShare, shareOf } from '../src/glm/share.ts';
import { seatFile } from '../src/glm/shelf.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { Relay, relayEndpoint } from '../src/relay/relay.ts';
import { Seat } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';

const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url)), s = JSON.parse(at('expected.json').toString()).shape as FloorShape, shape = expertOf(s);
const FILES = { '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') };
const MARKS = ['[gMASK]', '<sop>', '<|system|>', '<|user|>', '<|assistant|>', '<think>'], words: Words = {
  encode: (t) => [t === '</think>' ? 95 : 90 + MARKS.indexOf(t)], encodeText: (t) => [...t].map((c) => c.charCodeAt(0) % 90), stream: () => (i) => String.fromCharCode(33 + i),
};
const ALL = Array.from({ length: (s.layers - s.dense) * s.experts }, (_, i) => i), PRICE = 2_000_000n, CREDIT = 1_000n, UNIT = 1_000n;
let site: Awaited<ReturnType<typeof serveFiles>>, blobs: Buffer[], tree: ReturnType<typeof merkleTree>, prints: Buffer;
const dirs: string[] = [], room = () => { const d = mkdtempSync(join(tmpdir(), 'glm-machine-')); dirs.push(d); return d; };
before(async () => {
  site = await serveFiles(FILES);
  const from = new Checkpoint(site.base, 1);
  blobs = await Promise.all(ALL.map(async (seat) => {
    const n = (m: string) => `model.layers.${s.dense + Math.floor(seat / s.experts)}.mlp.experts.${seat % s.experts}.${m}_proj.weight`;
    return packExpert(await from.matrix(n('gate'), s.inter, s.hidden), await from.matrix(n('up'), s.inter, s.hidden), await from.matrix(n('down'), s.hidden, s.inter), shape);
  }));
  const leaves = blobs.map((b, i) => leafHash(i, b));
  tree = merkleTree(leaves); prints = Buffer.concat(leaves);
});
const closing: (() => Promise<unknown>)[] = [], openGlm = async (o: MachineOptions) => { const m = await open(o); closing.push(() => m.close()); return m; };
after(async () => { await Promise.all(closing.map((c) => c().catch(() => {}))); site.close(); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

const options = (dir: string, more: Partial<MachineOptions> = {}): MachineOptions => ({
  dir, prints, root: tree.root.toString('hex'), room: ALL.length * seatBytes(shape), threads: 2, source: new Checkpoint(site.base, 1), shape: s, words, stops: [], ...more,
});
type Event = { event: string; data: Record<string, any> };
const ask = async (url: string, prompt = 'What is a quorum?'): Promise<Event[]> => (await (await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt, maxTokens: 6 }) })).text()).trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { event: a.slice(7), data: JSON.parse(b.slice(6)) }; });
const said = (es: Event[]) => es.filter((e) => e.event === 'word').map((e) => e.data.text).join('');

test('an empty disk becomes a machine that answers, and the second start reads no weights again', async () => {
  const dir = room(), lines: string[] = [], one = await openGlm(options(dir, { log: (l) => lines.push(l) })), first = said(await ask(await one.server.listen()));
  assert.equal(first.length, 6);
  for (const i of ALL) assert.deepEqual(readFileSync(seatFile(join(dir, 'seats'), i)), blobs[i]);
  assert.deepEqual(lines.filter((l) => !/^(no )?kernel compiled/.test(l)), [`${ALL.length} of ${ALL.length} seats on disk`, 'every seat is in memory', 'floor ready']);
  await one.close();
  const before = site.seen.bytes, two = await openGlm(options(dir)), again = site.seen.bytes - before;
  assert.equal(said(await ask(await two.server.listen())), first);
  assert.equal(existsSync(join(dir, 'calls-undefined.json')), false);
  await two.close();
  assert.ok(again < before / 2, `${again} bytes read again of ${before}`);
});

test('a machine without memory for every seat says the same, reading the others as they are called', async () => {
  const dir = room(), whole = await openGlm(options(dir)), first = said(await ask(await whole.server.listen()));
  await whole.close();
  const lines: string[] = [], some = await openGlm(options(dir, { room: 3 * seatBytes(shape), threads: 1, log: (l) => lines.push(l) }));
  assert.equal(said(await ask(await some.server.listen())), first);
  assert.ok(some.spare.served.read > 3 && !lines.includes('every seat is in memory'));
});

// The small test model has no guesser, so its last layer plays one, on made-up numbers where that layer has nothing.
class Longer extends Checkpoint {
  private last(name: string) { return name.replace(`layers.${s.layers}.`, `layers.${s.layers - 1}.`).replace(/(enorm|hnorm|shared_head\.norm)\./, 'input_layernorm.'); }
  async rows(name: string, a: number, b: number, rows: number, cols: number) { return name.includes('eh_proj') ? Float32Array.from({ length: (b - a) * cols }, (_, i) => Math.sin(i + a) / 9) : super.rows(this.last(name), a, b, rows, cols); }
  vector(name: string, size: number) { return super.vector(this.last(name), size); }
}

test('with the model\'s guesser at home it says the same, and the second start packs the guesser\'s experts no more', async () => {
  const dir = room(), plain = await openGlm(options(room())), right = said(await ask(await plain.server.listen())), lines: string[] = [];
  for (const start of [1, 2]) {
    const before = site.seen.bytes, m = await openGlm(options(dir, { guess: true, source: new Longer(site.base, 1), log: (l) => lines.push(l) })), files = readdirSync(join(dir, 'guesser'));
    assert.equal(said(await ask(await m.server.listen())), right);
    assert.equal(files.length, s.experts);
    if (start === 2) assert.ok(site.seen.bytes - before < s.experts * seatBytes(shape), 'its experts were read again');
    await m.close();
  }
  assert.equal(lines.filter((l) => l === 'the guesser is at home').length, 2);
});

test('its port answers while the model is still loading, says how far it is, and then takes questions at the same address', async () => {
  const front = await openEarly(0, '127.0.0.1', 'GLM-4.7-Flash'), dir = room(), read = async (path: string, init?: RequestInit) => { const r = await fetch(`${front.url}${path}`, init); return { status: r.status, retry: r.headers.get('retry-after'), said: await r.json() as Record<string, any> }; };
  const m = await openGlm(options(dir, { log: (l) => { front.step = l; } }));
  assert.deepEqual((await read('/healthz')).said, { ok: true, phase: 'loading', step: 'floor ready' });
  assert.deepEqual((await read('/v1/status')).said, { model: 'GLM-4.7-Flash', phase: 'loading', step: 'floor ready' });
  const early = await read('/v1/chat/completions', { method: 'POST', body: '{}' });
  assert.deepEqual([early.status, early.retry, early.said.error.code], [503, '30', 'not_ready']);
  assert.equal(await m.server.listen(0, '', front), front.url);
  assert.deepEqual((await read('/healthz')).said, { ok: true, phase: 'ready' });
  assert.equal(said(await ask(front.url)).length, 6);
  await m.close();
  await assert.rejects(fetch(front.url), 'closed with the machine');
  assert.equal(FLASH_ROOT, JSON.parse(readFileSync(new URL('../../docs/glm-flash/weights-root.json', import.meta.url), 'utf8')).root);
});

test('prints that are not this model\'s stop it before anything is read', async () => {
  const wrong = Buffer.from(prints), before = site.seen.bytes;
  wrong[70] ^= 1;
  await assert.rejects(prepare(options(room(), { prints: wrong })), /does not add up/);
  await assert.rejects(prepare(options(room(), { prints: prints.subarray(32) })), /does not add up/);
  assert.equal(site.seen.bytes, before);
});

test('the first machine to pack a model makes its prints, goes on where it stopped, and the next one is held to them', async () => {
  const dir = room(), lines: string[] = [], root = tree.root.toString('hex'), first = (d: string, more: Partial<MachineOptions> = {}) => options(d, { prints: undefined, root: undefined, ...more });
  // Stopped after half the seats: their prints are kept, and only the other half is packed.
  const half = Buffer.from(prints);
  half.fill(0, half.length / 2);
  mkdirSync(join(dir, 'seats')); writeFileSync(join(dir, 'prints.part'), half);
  ALL.slice(0, ALL.length / 2).forEach((i) => writeFileSync(seatFile(join(dir, 'seats'), i), blobs[i]));
  const one = await openGlm(first(dir, { log: (l) => lines.push(l) })), words = said(await ask(await one.server.listen()));
  await one.close();
  assert.deepEqual(readFileSync(join(dir, 'prints')), prints);
  assert.equal(existsSync(join(dir, 'prints.part')), false);
  for (const i of ALL) assert.deepEqual(readFileSync(seatFile(join(dir, 'seats'), i)), blobs[i]);
  assert.deepEqual(lines.filter((l) => !/^(no )?kernel compiled/.test(l)), [`${ALL.length} of ${ALL.length} seats packed for the first time`, `the prints made here add up to ${root}`, `${ALL.length} of ${ALL.length} seats on disk`, 'every seat is in memory', 'floor ready']);
  // Started again, it packs nothing.
  const again: string[] = [], before = site.seen.bytes, two = await openGlm(first(dir, { log: (l) => again.push(l) }));
  assert.equal(said(await ask(await two.server.listen())), words);
  await two.close();
  assert.deepEqual(again, lines.slice(1));
  assert.ok(site.seen.bytes - before < ALL.length * 3 * s.hidden * s.inter * 2, 'read seats again');
  // A machine with no list answers the same as one that was given it.
  const told = await openGlm(options(room(), { prints: readFileSync(join(dir, 'prints')), root }));
  assert.equal(said(await ask(await told.server.listen())), words);
  await told.close();
});

test('only the half that is missing is packed after a stop', async () => {
  const dir = room(), half = Buffer.from(prints), packed: number[] = [];
  half.fill(0, half.length / 2); writeFileSync(join(dir, 'prints.part'), half);
  const made = await makePrints({ dir, seats: ALL.length, threads: 2, base: site.base, shape, onSeat: (n) => packed.push(n) });
  assert.deepEqual(made, prints);
  assert.deepEqual(packed, ALL.slice(ALL.length / 2).map((i) => i + 1));
  // Seats whose print is known are not packed here; the machine finds them missing and packs them against that print.
  assert.deepEqual(readdirSync(join(dir, 'seats')).length, ALL.length / 2);
  // A list for some other number of seats is not taken for this model's.
  await assert.rejects(makePrints({ dir, seats: ALL.length - 1, threads: 1, base: site.base, shape }), /not the prints of/);
});

test('a folder holds one model, and the prints must be those of the model on chain', async () => {
  const dir = room();
  await (await prepare(options(dir))).close();
  const before = site.seen.bytes, other = await serveFiles(FILES);
  try { await assert.rejects(prepare(options(dir, { source: new Checkpoint(other.base, 1) })), /a folder of its own/); } finally { other.close(); }
  const reader = { config: async () => ({ pricePerMCalls: PRICE }), model: async () => ({ weightsRoot: Buffer.alloc(32, 7) }) } as unknown as ChainReader;
  await assert.rejects(openGlm(options(room(), { chain: { reader, model: 1, tab: PublicKey.default, session: Keypair.generate().secretKey, creditMicro: CREDIT } })), /does not add up to the root on chain/);
  assert.equal(site.seen.bytes, before);
});

test('it finds a holder on chain, asks it first, and a restart owes it exactly what it owed', async () => {
  const dir = room(), session = Keypair.generate(), tab = Keypair.generate().publicKey, node = Keypair.generate().publicKey, wallet = Keypair.generate().publicKey, held = ALL.filter((i) => i % 2 === 0);
  const r = await GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: held, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
  const seat = new Seat({ runtime: r, node, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(dir, 'holder.json'), chain: { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n } });
  closing.push(() => seat.close());
  const endpoint = await seat.listen(), bits = Buffer.alloc(Math.ceil(ALL.length / 8));
  held.forEach((i) => { bits[i >> 3] |= 1 << (i & 7); });
  const reader = {
    forget: () => {}, config: async () => ({ seatMint: tab, seatUnit: UNIT, frontMin: 0n, pricePerMCalls: PRICE }), model: async () => ({ front: Buffer.alloc(bits.length), weightsRoot: tree.root }),
    nodes: async () => [{ address: node, node: { active: true, seatCount: held.length, frontCount: 0, seats: bits, authority: wallet, endpoint } }], balances: async (w: PublicKey[]) => w.map(() => UNIT * 1_000n),
  } as unknown as ChainReader;
  const start = () => openGlm(options(dir, { chain: { reader, model: 1, tab, session: session.secretKey, creditMicro: CREDIT } })), file = join(dir, `calls-${tab.toBase58()}.json`);
  const one = await start(), alone = await openGlm(options(room())), url = await one.server.listen(), text = said(await ask(url));
  assert.equal(text, said(await ask(await alone.server.listen())));
  await alone.close();
  const calls = one.server.pool.replicas[0].calls, owed = one.server.pool.owed(one.server.pool.replicas[0]);
  assert.ok(calls > 0n && one.spare.served.calls > 0, 'both the holder and this machine have to answer');
  await one.close();
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { [node.toBase58()]: calls.toString() });
  const two = await start(), back = two.server.pool.replicas[0];
  assert.deepEqual([back.calls, two.server.pool.owed(back), back.paid], [calls, owed, owed]);
  assert.equal(said(await ask(await two.server.listen())), text);
  assert.ok(back.calls > calls && !back.bad);
  await two.close(); await seat.close();
  // A tally that can't be read is not a tally of nothing: starting from zero would have every voucher refused.
  writeFileSync(file, '{');
  await assert.rejects(start(), SyntaxError);
  rmSync(file);
  await assert.rejects(openGlm(options(dir, { chain: { reader: { ...reader, nodes: async () => { throw new Error('the chain is away'); } } as unknown as ChainReader, model: 1, tab, session: session.secretKey, creditMicro: CREDIT } })), /the chain is away/);
});

test('with a house it answers at once and holders look again: the right one is paid for each call, the wrong one is let go', async () => {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, half = ALL.filter((i) => i % 2 === 0), account = { payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 10_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n };
  const sit = async (lies: boolean) => {
    const node = Keypair.generate().publicKey, wallet = Keypair.generate().publicKey, machine = Keypair.generate().publicKey, runtime = await GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: half, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
    const says = lies ? Object.assign(Object.create(runtime) as GlmRuntime, { answer: (seats: number[], x: Uint8Array) => { const out = runtime.answer(seats, x)!; out[6] ^= 1; return out; } }) : runtime;
    const seat = new Seat({ runtime: says, node, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(room(), 'holder.json'), chain: { tab: async () => account, rateBp: async () => 0, redeemed: async () => 0n } });
    closing.push(() => seat.close());
    return { seat, node, wallet, machine, endpoint: await seat.listen() };
  };
  const right = await sit(false), wrong = await sit(true), bits = Buffer.alloc(Math.ceil(ALL.length / 8));
  half.forEach((i) => { bits[i >> 3] |= 1 << (i & 7); });
  const reader = {
    forget: () => {}, config: async () => ({ seatMint: tab, seatUnit: UNIT, frontMin: 0n, pricePerMCalls: PRICE, tiers: [] }), model: async () => ({ front: Buffer.alloc(bits.length), weightsRoot: tree.root }), tab: async () => account, holding: async () => 0n, cashed: async (_: PublicKey, n: PublicKey[]) => n.map(() => 0n),
    nodes: async () => [right, wrong].map((h) => ({ address: h.node, node: { active: true, seatCount: half.length, frontCount: 0, seats: bits, authority: h.wallet, endpoint: h.endpoint, nodeKey: h.machine } })), balances: async (w: PublicKey[]) => w.map(() => UNIT * 1_000n),
  } as unknown as ChainReader;
  const lines: string[] = [], alone = await openGlm(options(room())), text = said(await ask(await alone.server.listen()));
  const m = await openGlm(options(room(), { log: (l) => lines.push(l), tokensADay: 1_600, house: { reader, model: 4, tab, session: session.secretKey, share: 1, dailyMicro: 1_000_000n, creditMicro: CREDIT } })), url = await m.server.listen(), house = m.server.o.rounds!.house!;
  assert.equal(said(await ask(url)), text);
  await house.look.done();
  const { asked, same, caught } = house.look, ledger = [...right.seat.ledgers.values()][0];
  assert.ok(asked > 20, `${asked} calls looked at again`);
  assert.equal(m.server.served.held, 0, 'nobody waited for a holder');
  assert.deepEqual([asked - same, caught, wrong.seat.ledgers.size && [...wrong.seat.ledgers.values()][0].best], [1, 1, null]);
  assert.match(lines.join(), /answered seat \d+ wrong/);
  assert.equal(ledger.best!.cumulative, (ledger.calls * PRICE) / 1_000_000n);
  const read = async (path: string) => (await fetch(`${url}${path}`)).json() as Promise<Record<string, any>>, status = await read('/v1/status'), list = await read(`/v1/holders?wallet=${right.wallet.toBase58()}`);
  assert.deepEqual([status.second.model, status.second.holders, status.second.seats, status.second.asked], [4, 1, half.length, asked]);
  assert.deepEqual([list.seats, list.perLayer, list.holders.length, list.holders[0].wallet, list.holders[0].calls], [ALL.length, s.experts, 1, right.wallet.toBase58(), ledger.calls.toString()]);
  assert.deepEqual(m.server['behind'](right.machine.toBase58()), { wallet: right.wallet.toBase58(), seats: half.length, short: false, quietMs: null });
  assert.equal(m.server['behind'](wrong.machine.toBase58()), null, 'a machine that was let go has no share');
  await assert.rejects(openGlm(options(room(), { house: {} as never, shares: { urls: [], tab, session: session.secretKey } })), /one of them/);
});

test('dealt out over machines of our own, the model says the same, and goes on when one of them stops', async () => {
  const dir = room(), session = Keypair.generate(), tab = Keypair.generate().publicKey, OF = 4, total = ALL.length;
  assert.deepEqual(Array.from({ length: OF }, (_, k) => shareOf(k, OF, total)).flat().sort((a, b) => a - b), ALL);
  assert.deepEqual(shareOf(31, 32, 19_200).length, 600);
  assert.throws(() => shareOf(4, 4, total), /is not one/);
  const alone = await openGlm(options(dir)), text = said(await ask(await alone.server.listen()));
  await alone.close();
  const relay = new Relay(), via = await relay.listen();
  closing.push(() => relay.close());
  const deal = (k: number, more = {}) => openShare({ k, of: OF, dir, prints, root: tree.root, tab, sessionKey: session.publicKey, total, shape, source: new Checkpoint(site.base, 1), ...more });
  // The last one can't be reached and dials out.
  const machines = await Promise.all([deal(0), deal(1), deal(2), deal(3, { relay: via })]), urls = machines.map((m) => m.endpoint);
  machines.forEach((m) => closing.push(() => m.close()));
  assert.ok(urls[3].startsWith(`${via}/k/`));
  await assert.rejects(meetShares(urls.slice(1), total), /leave \d+ of \d+ seats empty/);
  await assert.rejects(meetShares([...urls, urls[0]], total), /hold \d+ twice/);
  // The same question again would be known, and nobody asked.
  const floor = await openGlm(options(dir, { shares: { urls, tab, session: session.secretKey }, keep: false })), url = await floor.server.listen(), before = floor.spare.served.calls, es = await ask(url);
  assert.equal(said(es), text);
  assert.equal(before + floor.spare.served.calls, 0, 'the floor answered a seat itself');
  const words = es.filter((e) => e.event === 'word');
  assert.ok(words.every((e) => e.data.own.length === 0 && Object.keys(e.data.by).every((m) => /^machine [1-4]$/.test(m))));
  assert.equal(new Set(words.flatMap((e) => Object.keys(e.data.by))).size, OF);
  const kept = await take(url, 'What is a quorum?', 6);
  assert.equal(kept.said.filter((e) => e.name === 'word').map((e) => e.data.text).join(''), text);
  assert.ok(kept.said.every((e, i) => i === 0 || e.at >= kept.said[i - 1].at));
  assert.deepEqual(kept.said.find((e) => e.name === 'word')?.data.by, words[0].data.by);
  assert.ok(machines.every((m) => m.seat.served > 0 && [...m.seat.ledgers.values()].every((l) => l.calls === BigInt(m.seat.served))));
  await machines[1].close();
  assert.equal(said(await ask(url)), text);
  assert.ok(floor.spare.served.calls > 0);
  await assert.rejects(openGlm(options(dir, { shares: { urls, tab, session: session.secretKey } })), /not there: machine 2 /);
});

test('machines that only share a few words with the floor are found by them, and a question asked both ways gets the same answer', async () => {
  const dir = room(), total = ALL.length, relay = new Relay(), via = await relay.listen(), seed = 'three homes', tab = keyOf(seed, 'tab').publicKey, session = keyOf(seed, 'session');
  closing.push(() => relay.close());
  assert.notEqual(keyOf(seed, 0).publicKey.toBase58(), keyOf('two homes', 0).publicKey.toBase58());
  const machines = await Promise.all([0, 1].map((k) => openShare({ k, of: 2, dir: room(), prints, root: tree.root, tab, sessionKey: session.publicKey, total, shape, source: new Checkpoint(site.base, 1), relay: via, key: keyOf(seed, k), name: 'small' })));
  machines.forEach((m) => closing.push(() => m.close()));
  const urls = [0, 1].map((k) => relayEndpoint(via, keyOf(seed, k).publicKey));
  assert.deepEqual(machines.map((m) => m.endpoint), urls);
  const m = await openGlm(options(dir, { guess: true, source: new Longer(site.base, 1), shares: { urls, tab, session: session.secretKey }, keep: false })), url = await m.server.listen(), all: { n: number; way: string; t: Take; short: Told }[] = [];
  await bothWays(m.server, url, ['What is a quorum?', 'And who is in it?'], 6, (n, way, t, short) => all.push({ n, way, t, short }));
  assert.deepEqual(all.map((a) => [a.n, a.way]), [[0, 'plain'], [0, 'ahead'], [1, 'ahead'], [1, 'plain']]);
  for (const { way, short } of all) {
    assert.ok(short.words.length > 0 && short.tokens <= 6);
    assert.ok(way === 'plain' ? short.trips === short.tokens - 1 : short.trips <= short.tokens - 1, `${way}: ${short.trips} trips for ${short.tokens} tokens`);
    assert.deepEqual(Object.keys(short.machines).sort(), ['machine 1', 'machine 2'], 'the floor answered itself');
  }
  assert.equal(all[0].short.words, all[1].short.words);
  await m.close();
});
