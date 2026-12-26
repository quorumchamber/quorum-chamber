import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { verifyVoucher } from '../src/chain/voucher.ts';
import type { Replica, SwarmEvent } from '../src/floor/pool.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { Ahead } from '../src/ahead.ts';
import { FloorLayer, chances, embed, nextToken, reading, thoughts, type FloorShape } from '../src/glm/floor.ts';
import type { Home } from '../src/glm/guess.ts';
import { LiveGlm } from '../src/glm/live.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import { keepSeat } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { Seat, type Runtime } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';

// A small random model with GLM-5.2's architecture (devtools/glm-tiny.py), its experts packed and held by machines that only
// speak HTTP, get paid by signed vouchers and are checked against each other: the whole live path, but for the size.
const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url));
const { shape: s, tokens: PROMPT } = JSON.parse(at('expected.json').toString()) as { shape: FloorShape; tokens: number[] };
const PRICE = 2_000_000_000n, CREDIT = 200_000n, N = 12, SEATS = (s.layers - s.dense) * s.experts, ALL = [...Array(SEATS).keys()], shape = { hidden: s.hidden, inter: s.inter };
let site: Awaited<ReturnType<typeof serveFiles>>, live: LiveGlm, load: (seats: number[]) => Promise<GlmRuntime>, spare: (dir: string) => SpareSeats, alone: number[];
/** What one machine holding everything says, reading the whole sentence again for every token. */
let byItself: (prompt: number[], n: number) => Promise<number[]>, through: (tokens: number[]) => Promise<Float64Array[]>;

before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  const from = new Checkpoint(site.base, 1);
  const blobs = await Promise.all(ALL.map(async (seat) => {
    const n = (m: string) => `model.layers.${s.dense + Math.floor(seat / s.experts)}.mlp.experts.${seat % s.experts}.${m}_proj.weight`;
    return packExpert(await from.matrix(n('gate'), s.inter, s.hidden), await from.matrix(n('up'), s.inter, s.hidden), await from.matrix(n('down'), s.hidden, s.inter), shape);
  }));
  const prints = blobs.map((b, i) => leafHash(i, b)), tree = merkleTree(prints);
  spare = (dir) => { blobs.forEach((b, i) => keepSeat(dir, i, b)); return new SpareSeats({ dir, prints: Buffer.concat(prints), root: tree.root, room: 5 * seatBytes(shape), threads: 2, shape }); };
  load = (seats) => GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
  live = await LiveGlm.open(from, { shape: s });

  const all = await load(ALL), layers = await Promise.all(Array.from({ length: s.layers }, (_, i) => FloorLayer.read(from, i, s)));
  through = async (tokens) => {
    let xs = await embed(from, tokens, s);
    layers.forEach((l, i) => { xs = l.attend(xs).map((x) => { const { shown, picks } = l.route(x); return l.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e) => [e, decodeOutput(all.answer([(i - s.dense) * s.experts + e], encodeInput(shown))!, s.hidden)]))); }); });
    return xs;
  };
  byItself = async (prompt, n) => {
    const said = [...prompt];
    for (let k = 0; k < n; k++) {
      const xs = await through(said);
      said.push(chances((await nextToken(from, [xs.at(-1)!], s))[0], 1)[0].token);
    }
    return said.slice(prompt.length);
  };
  alone = await byItself(PROMPT, N);
});
after(() => site.close());

const seeded = (seed: number) => { let v = seed >>> 0; return () => ((v = (Math.imul(v ^ (v >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); };
/** An honest runtime but for one thing: its answers are off in the last place, from its `after`th call on. */
const liar = (r: Runtime, after: number): Runtime => { let n = 0; return { name: r.name, seats: r.seats, has: (i) => r.has(i), expects: r.expects, vector: r.vector, answer: (i, x) => { const y = r.answer(i, x); if (y && n++ >= after) y[4] ^= 1; return y; } }; };

async function chamber(plan: [string, number[]][], more: { lie?: Record<string, number>; probation?: number; crossCheck?: number; spare?: SpareSeats } = {}) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, dir = mkdtempSync(join(tmpdir(), 'quorum-live-')), seats: Seat[] = [], replicas: Replica[] = [], events: SwarmEvent[] = [];
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  for (const [label, held] of plan) {
    const node = Keypair.generate().publicKey, honest = await load(held), after = more.lie?.[label];
    const seat = new Seat({ runtime: after === undefined ? honest : liar(honest, after), node, chain, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(dir, `${label}.json`) });
    replicas.push({ address: node, authority: node, endpoint: await seat.listen(), seats: new Set(held), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n }); seats.push(seat);
  }
  const pool = live.pool({ tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: CREDIT, replicas, probation: more.probation ?? 3, crossCheck: more.crossCheck ?? 0.5, spare: more.spare?.answer, fetchExpert: async (i) => load([i]), random: seeded(7), onEvent: (e) => events.push(e) });
  return { pool, seats, replicas, events, tab, session, close: () => Promise.all(seats.map((v) => v.close())) };
}
const HALVES: [string, number[]][] = [['north', ALL.filter((i) => i < SEATS / 2)], ['south', ALL.filter((i) => i >= SEATS / 2)], ['east', ALL.filter((i) => i % 2 === 0)]];

test('machines that hold a few seats each say what one machine holding all of them says', async () => {
  const c = await chamber(HALVES);
  try {
    const said = await live.say(PROMPT, N, c.pool);
    assert.deepEqual(said.tokens, alone);
    assert.equal(said.rewinds, 0);
    assert.ok(new Set(alone).size > 2, 'the sentence must not be one token over and over, or this proves little');
    const steps = PROMPT.length + N - 1, asked = steps * (s.layers - s.dense) * s.called, checks = c.events.filter((e) => e.kind === 'call').reduce((a, e) => a + (e.kind === 'call' ? e.seats.length : 0), 0) - asked;
    assert.ok(said.traces.every((t) => t.calls.length === s.layers - s.dense && t.calls.every((k) => k.seats.length === s.called * t.read.length)));
    assert.equal(c.replicas.reduce((a, r) => a + Number(r.calls), 0), asked + checks);
    assert.ok(checks > 0, 'some answers must have been asked of a second holder');
  } finally { await c.close(); }
});

test('the floor works out its own expert while the seats are still answering', async (t) => {
  const { pool, close } = await chamber([['a', ALL]]), ask = pool.many, share = FloorLayer.prototype.share;
  let own = 0, meanwhile = 0;
  t.after(() => { FloorLayer.prototype.share = share; return close(); });
  FloorLayer.prototype.share = function (shown) { own++; return share.call(this, shown); };
  pool.many = async (...asked) => {
    const had = own, back = await ask(...asked);
    for (let i = 0; own === had && i < 200; i++) await new Promise((go) => setTimeout(go, 5));
    if (own > had) meanwhile++;
    return back;
  };
  const { tokens } = await live.say(PROMPT, 1, pool);
  assert.deepEqual(tokens, alone.slice(0, 1));
  assert.equal(meanwhile, s.layers - s.dense);
});

test('every machine ends with a signed voucher for exactly the calls it answered', async () => {
  const c = await chamber(HALVES);
  try {
    await live.say(PROMPT, N, c.pool);
    await c.pool.settle();
    c.replicas.forEach((r, i) => {
      const l = [...c.seats[i].ledgers.values()][0];
      assert.equal(l.calls, r.calls);
      assert.equal(l.best!.cumulative, c.pool.owed(r));
      assert.ok(verifyVoucher(c.session.publicKey, c.tab, r.address, l.best!));
    });
  } finally { await c.close(); }
});

test('a machine that starts lying mid-sentence is caught, unpaid from then on, and the sentence does not change', async () => {
  const c = await chamber(HALVES, { lie: { east: 9 }, crossCheck: 1 });
  try {
    const said = await live.say(PROMPT, N, c.pool), east = c.replicas[2];
    assert.deepEqual(said.tokens, alone);
    assert.match(east.bad ?? '', /wrong \(second-opinion\)/);
    assert.ok(said.rewinds >= 1);
    const paid = east.paid;
    await c.pool.settle();
    assert.equal(east.paid, paid);
    assert.ok(c.replicas.slice(0, 2).every((r) => !r.bad), 'nobody honest was dropped');
  } finally { await c.close(); }
});

test('a missing seat, a cut reply and a conversation too long are errors, not guesses', async () => {
  const c = await chamber([['north', ALL.filter((i) => i < SEATS / 2)]]);
  try {
    await assert.rejects(live.say(PROMPT, 1, c.pool), /no seated holder for seat/);
    assert.throws(() => live.say(PROMPT, s.window, c.pool), /2048 tokens at most/);
    assert.throws(() => live.say([], 1, c.pool), /nothing to say/);
    assert.throws(() => c.pool.o.wire.read(Buffer.alloc(100), 1), /not a whole number of answers/);
  } finally { await c.close(); }
});

test('with only some seats held, the floor answers for the rest and the sentence is the same', async () => {
  const rest = spare(mkdtempSync(join(tmpdir(), 'quorum-spare-'))), c = await chamber([['north', ALL.filter((i) => i % 3 === 0)]], { spare: rest, probation: 0, crossCheck: 0 });
  try {
    const said = await live.say(PROMPT, N, c.pool), asked = said.traces.flatMap((t) => t.calls.flatMap((k) => k.seats)), own = asked.filter((i) => i % 3 !== 0);
    assert.deepEqual(said.tokens, alone);
    assert.ok(own.length > 0 && own.length < asked.length);
    assert.equal(rest.served.calls, own.length);
    assert.equal(Number(c.replicas[0].calls), asked.length - own.length, 'a held seat is asked of its holder, and only its holder is owed');
    assert.deepEqual(c.events.flatMap((e) => (e.kind === 'local' ? [e.seat] : [])), own);
  } finally { await rest.close(); await c.close(); }
});

test('a long prompt goes through many tokens at a time, in requests a relay can carry, and nothing changes', async () => {
  const c = await chamber([['all', ALL]], { probation: 0, crossCheck: 0 }), long = Array.from({ length: 70 }, (_, i) => (i * 37 + 5) % s.vocab);
  try {
    const said = await live.say(long, 2, c.pool), asked = c.events.flatMap((e) => (e.kind === 'call' ? [e.seats.length] : []));
    assert.deepEqual(said.tokens, await byItself(long, 2));
    assert.deepEqual(said.traces.map((t) => t.read.length), [64, 6, 1]);
    assert.ok(Math.max(...asked) === 16 && asked.length < asked.reduce((a, b) => a + b, 0) / 8, `${asked.length} requests`);
    assert.equal(Number(c.replicas[0].calls), 71 * (s.layers - s.dense) * s.called);
  } finally { await c.close(); }
});

test('a request that names seats for more vectors than it brings is refused and not counted', async () => {
  const c = await chamber([['all', ALL]]), { endpoint } = c.replicas[0], x = encodeInput(Float64Array.from({ length: s.hidden }, (_, i) => Math.cos(i)));
  const ask = (seats: string, body: Uint8Array) => fetch(`${endpoint}/v1/call`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-quorum-tab': c.tab.toBase58(), 'x-quorum-seats': seats }, body: new Uint8Array(body) });
  try {
    for (const [seats, body, status] of [['1,2;3', x, 400], ['1;', Buffer.concat([x, x]), 409], ['1', Buffer.concat([x, x]), 400], ['1;999', Buffer.concat([x, x]), 409]] as const) assert.equal((await ask(seats, body)).status, status, seats);
    assert.equal(c.seats[0].served, 0);
    const both = new Uint8Array(await (await ask('1,2;3', Buffer.concat([x, x]))).arrayBuffer()), alone = await Promise.all(['1,2', '3'].map(async (v) => Buffer.from(await (await ask(v, x)).arrayBuffer())));
    assert.deepEqual(Buffer.from(both), Buffer.concat(alone));
    assert.equal(c.seats[0].served, 6);
  } finally { await c.close(); }
});

/** A guesser that knows how the sentence goes on, but for the guesses `slip` picks. It holds the floor to what a guesser is given. */
async function knowing(slip: (n: number) => boolean): Promise<{ live: LiveGlm; asked: () => number }> {
  const from = new Checkpoint(site.base, 1), all = [...PROMPT, ...alone], truth = await thoughts(from, await through(all), s), words = await embed(from, all, s);
  const alike = (a: Float64Array, b: Float64Array) => { const dot = (x: Float64Array, y: Float64Array) => x.reduce((t, v, i) => t + v * y[i], 0); return dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b)); };
  let asked = 0;
  const guesser: Home['guesser'] = {
    room: (n) => reading(s, n),
    think: async (steps) => steps.map(({ thought, word, kept }) => {
      const at = kept.count++, sure = asked++ && slip(asked);
      assert.ok(kept.count <= kept.room, 'no more words than there is room for');
      // Going on from a wrong guess of its own it is somewhere else, and may say what it likes.
      if (alike(word, words[at + 1]) < 0.9999) return truth[0].map((v) => v * 1e4);
      assert.ok(alike(thought, truth[at]) > 0.9999, `the thought at word ${at}`);
      return truth[sure ? at : at + 1].map((v) => v * 1e4);
    }),
  };
  return { live: await LiveGlm.open(from, { shape: s, home: { guesser, ask: async () => [] } }), asked: () => asked };
}

test('with the model\'s own guesser at home the same sentence takes fewer trips', async () => {
  const c = await chamber([['all', ALL]], { probation: 0, crossCheck: 0 }), sure = await knowing(() => false), ahead = new Ahead(3);
  try {
    const said = await sure.live.say(PROMPT, N, c.pool, undefined, [], undefined, ahead);
    assert.deepEqual(said.tokens, alone);
    assert.equal(said.traces.filter((t) => t.calls.length).length, 1 + Math.ceil((N - 1) / 4), 'the prompt, and then four words a trip');
    assert.deepEqual([ahead.tally.tried, ahead.tally.right], [8, 8]);
  } finally { await c.close(); }
});

test('its wrong guesses change nothing, nor does a machine that lies while it guesses', async () => {
  for (const lie of [undefined, { east: 9 }]) for (const every of [2, 3, 5]) {
    const c = await chamber(HALVES, { lie, crossCheck: 1 }), some = await knowing((n) => n % every === 0);
    try {
      const said = await some.live.say(PROMPT, N, c.pool, undefined, [], undefined, new Ahead(4));
      assert.deepEqual(said.tokens, alone);
      assert.ok(some.asked() > 0 && (!lie || said.rewinds >= 1));
      assert.ok(said.traces.filter((t) => t.calls.length).length < N);
    } finally { await c.close(); }
  }
});
