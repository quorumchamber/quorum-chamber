import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import type { Replica } from '../src/floor/pool.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { chatTokens, introTokens, type Words } from '../src/glm/chat.ts';
import type { FloorShape } from '../src/glm/floor.ts';
import { LiveGlm, READ } from '../src/glm/live.ts';
import { packed } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime } from '../src/glm/runtime.ts';
import { GlmServer, type GlmServerOptions } from '../src/glm/server.ts';
import { keepSeat } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { Seat, type Runtime } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';

// The small GlmMoeDsa model, with letters for its words: token 0-89 is a character, 90-95 are the marks of the template.
const at = (f: string) => readFileSync(new URL(`fixtures/glm-tiny/${f}`, import.meta.url)), s = JSON.parse(at('expected.json').toString()).shape as FloorShape, shape = { hidden: s.hidden, inter: s.inter };
const MARKS = ['[gMASK]', '<sop>', '<|system|>', '<|user|>', '<|assistant|>', '<think>'], letter = (i: number) => String.fromCharCode(33 + i);
const words: Words = {
  encode: (t) => [t === '</think>' ? 95 : 90 + MARKS.indexOf(t)], encodeText: (t) => [...t].map((c) => c.charCodeAt(0) % 90), stream: () => letter,
};
const SEATS = (s.layers - s.dense) * s.experts, ALL = Array.from({ length: SEATS }, (_, i) => i), PRICE = 2_000_000n, CREDIT = 1_000n, N = 9;
let site: Awaited<ReturnType<typeof serveFiles>>, live: LiveGlm, blobs: Buffer[], tree: ReturnType<typeof merkleTree>, dir: string, spare: SpareSeats;
const closing: (() => Promise<unknown>)[] = [];
before(async () => {
  site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  const from = new Checkpoint(site.base, 1);
  blobs = await Promise.all(ALL.map(async (seat) => {
    const n = (m: string) => `model.layers.${s.dense + Math.floor(seat / s.experts)}.mlp.experts.${seat % s.experts}.${m}_proj.weight`;
    return packExpert(await from.matrix(n('gate'), s.inter, s.hidden), await from.matrix(n('up'), s.inter, s.hidden), await from.matrix(n('down'), s.hidden, s.inter), shape);
  }));
  const prints = blobs.map((b, i) => leafHash(i, b));
  tree = merkleTree(prints); dir = mkdtempSync(join(tmpdir(), 'glm-server-'));
  blobs.forEach((b, i) => keepSeat(dir, i, b));
  spare = new SpareSeats({ dir, prints: Buffer.concat(prints), root: tree.root, room: SEATS * seatBytes(shape), shape });
  live = await LiveGlm.open(from, { shape: s, mats: packed(from, { shape: s, dir: join(dir, 'floor') }) });
});
after(async () => { await Promise.all(closing.map((c) => c())); await spare.close(); site.close(); rmSync(dir, { recursive: true, force: true }); });

/** A server whose seats are held by these machines, and by nobody where none of them does. */
async function serve(plan: [string, number[]][] = [], lie: Record<string, number> = {}, more: Partial<GlmServerOptions> = {}, crossCheck = 1) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, replicas: Replica[] = [], seats: Seat[] = [];
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  for (const [label, held] of plan) {
    const node = Keypair.generate().publicKey, r = await GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: held, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
    let n = 0;
    const runtime: Runtime = label in lie ? { name: r.name, seats: r.seats, has: (i) => r.has(i), expects: r.expects, vector: r.vector, answer: (i, x) => { const y = r.answer(i, x); if (y && n++ >= lie[label]) y[5] ^= 0x40; return y; } } : r;
    const seat = new Seat({ runtime, node, chain, pricePerMCalls: PRICE, creditMicro: CREDIT, store: join(dir, `${node}.json`) });
    replicas.push({ address: node, authority: node, endpoint: await seat.listen(), seats: new Set(held), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n }); seats.push(seat);
  }
  const server = new GlmServer({ live, words, stops: [], pool: { tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: CREDIT, replicas, spare: spare.answer, crossCheck, random: seeded(2), fetchExpert: async (i) => GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: [i], fetch: async (k) => ({ bytes: blobs[k], proof: tree.proof(k) }), shape }) }, ...more });
  const url = await server.listen();
  closing.push(() => server.close(), ...seats.map((v) => () => v.close()));
  return { server, url, replicas, seats };
}
const seeded = (seed: number) => { let v = seed >>> 0; return () => ((v = (Math.imul(v ^ (v >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); };
type Event = { event: string; data: Record<string, any> };
const post = (url: string, body: unknown, signal?: AbortSignal) => fetch(`${url}/v1/chat`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), signal });
const events = (text: string): Event[] => text.trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { event: a.slice(7), data: JSON.parse(b.slice(6)) }; });
const chat = async (url: string, body: unknown) => events(await (await post(url, body)).text());
/** The text on an asker's page once every event has been applied. */
const page = (es: Event[]) => es.reduce((t, e) => (e.event === 'word' ? t + e.data.text : e.event === 'back' ? e.data.text : t), '');
const ASK = { prompt: 'What is a quorum?', maxTokens: N }, INTRO = 'A quorum is the minimum number of members. '.repeat(3);

test('it streams the model\'s own words, and says who answered every call', async () => {
  const none = await serve(), some = await serve([['north', ALL.filter((i) => i % 2 === 0)]]), a = await chat(none.url, ASK), b = await chat(some.url, ASK);
  const want = await live.say(chatTokens(words, [{ role: 'user', content: ASK.prompt }]), N, none.server.pool);
  assert.equal(page(a), want.tokens.map(letter).join(''));
  assert.equal(page(b), page(a), 'the same words, whoever holds the seats');
  assert.deepEqual(a.map((e) => e.event), ['queue', 'start', ...Array(N).fill('word'), 'done']);
  for (const e of b.filter((v) => v.event === 'word')) {
    const called = e.data.calls.flatMap((c: { seats: number[] }) => c.seats).sort((x: number, y: number) => x - y);
    assert.deepEqual([...e.data.own, ...(e.data.by.north ?? [])].sort((x, y) => x - y), called);
    assert.ok(e.data.own.every((i: number) => i % 2 === 1));
  }
  const { served, held, seats } = await (await fetch(`${some.url}/v1/status`)).json();
  assert.deepEqual([held, seats, served.chats, served.tokens], [SEATS / 2, SEATS, 1, N]);
  assert.equal(served.held, Number(some.replicas[0].calls));
  assert.equal(some.seats[0].served, served.held);
});

test('when a machine is caught, the words already shown are put right', async () => {
  const own = await serve();
  // It holds every seat, turns after a few words and is found out some words later: everything it touched goes.
  const all = await chat((await serve([['b', ALL]], { b: 48 }, {}, 0.3)).url, ASK), back = all.findIndex((e) => e.event === 'back');
  assert.ok(all.some((e) => e.event === 'caught' && e.data.by === 'b'));
  assert.ok(page(all.slice(0, back)).length > 1 && all[back].data.words === 0);
  assert.equal(page(all), page(await chat(own.url, ASK)));
  await lateLiar({});
});

/** A machine holds one seat that a later word is the first to call, and lies at once: the words before that one stay. */
async function lateLiar(more: Partial<GlmServerOptions>) {
  const short = { prompt: 'a', maxTokens: 14 }, honest = await chat((await serve([], {}, more)).url, short), right = page(honest), called = honest.filter((e) => e.event === 'word').map((e) => new Set<number>(e.data.calls.flatMap((c: { seats: number[] }) => c.seats)));
  const word = called.findIndex((c, k) => k >= 2 && [...c].some((i) => called.slice(0, k).every((b) => !b.has(i))));
  assert.ok(word >= 2, 'the sentence has to call a new seat late, or this proves nothing');
  const seat = [...called[word]].find((i) => called.slice(0, word).every((b) => !b.has(i)))!;
  const one = await chat((await serve([['b', [seat]]], { b: 0 }, more)).url, short), kept = one.find((e) => e.event === 'back')!;
  assert.deepEqual(kept.data, { words: word, text: right.slice(0, word) });
  assert.equal(page(one), right);
  assert.equal(one.at(-1)!.data.words, short.maxTokens);
}

test('the intro is read once, by this machine\'s own seats, and the words are those of reading it every time', async () => {
  const intro = INTRO, plan: [string, number[]][] = [['north', ALL]], talk = { messages: [{ role: 'user', content: 'Who are you?' }, { role: 'assistant', content: 'Many.' }, { role: 'user', content: 'How many?' }], maxTokens: N };
  const c = await serve(plan, {}, { intro }), whole = await serve(plan, {}, { intro });
  Object.assign(whole.server, { begun: undefined });
  assert.equal(c.replicas[0].calls, 0n);
  const known = introTokens(words, intro).length;
  assert.ok(known > READ);
  for (const body of [ASK, talk, ASK]) {
    const a = await chat(c.url, body), b = await chat(whole.url, body), at = (es: Event[]) => es.find((e) => e.event === 'start')!.data, read = (es: Event[]) => es.reduce((n, e) => n + (e.event === 'read' ? e.data.tokens : 0), 0);
    assert.deepEqual([page(a), at(a)], [page(b), { ...at(b), known }]);
    assert.deepEqual(a.filter((e) => e.event === 'word').map((e) => [e.data.id, e.data.chance]), b.filter((e) => e.event === 'word').map((e) => [e.data.id, e.data.chance]));
    assert.ok(read(a) < read(b));
  }
  // Someone else's intro is read as it is.
  assert.equal((await chat(c.url, { messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }], maxTokens: 2 })).find((e) => e.event === 'start')!.data.known, 0);
});

test('a machine caught after the intro takes back its words and not the intro', async () => {
  await lateLiar({ intro: INTRO });
});

test('it ends at the model\'s own stop, which is not shown', async () => {
  const c = await serve(), whole = page(await chat(c.url, ASK)), stop = whole.charCodeAt(3) - 33, cut = await chat((await serve([], {}, { stops: [stop] })).url, ASK), first = whole.indexOf(letter(stop));
  assert.equal(page(cut), whole.slice(0, first));
  assert.equal(cut.at(-2)!.data.stop, true);
});

test('people asking at once wait their turn, and one who leaves holds nobody up', async () => {
  const c = await serve(), leave = new AbortController(), alone = page(await chat(c.url, ASK));
  const gone = post(c.url, { prompt: 'x', maxTokens: 150 }, leave.signal).then((r) => r.text()).catch(() => 'left'), two = Promise.all([chat(c.url, ASK), chat(c.url, ASK)]);
  setTimeout(() => leave.abort(), 60);
  for (const es of await two) assert.equal(page(es), alone);
  assert.equal(await gone, 'left');
  assert.equal(c.server.status().queue, 0);
});

test('it refuses what it cannot answer, in plain words', async () => {
  const c = await serve([], {}, { longest: 40 });
  for (const [body, why] of [['{', /must be JSON/], [{}, /need a role and some text/], [{ messages: [{ role: 'assistant', content: 'hi' }] }, /last one is the user's/], [{ messages: [{ role: 'boss', content: 'hi' }] }, /need a role/], [{ prompt: 'x'.repeat(60), maxTokens: 4 }, /66 tokens; this conversation can be 36/]] as const) {
    const r = await post(c.url, body);
    assert.equal(r.status, 400); assert.match((await r.json()).error, why);
  }
  assert.equal((await fetch(`${c.url}/nothing`)).status, 404);
  assert.deepEqual(await (await fetch(`${c.url}/healthz`)).json(), { ok: true });
});

test('an app that speaks OpenAI\'s format gets the same words, and right ones when a machine is caught', async () => {
  const c = await serve([['north', ALL.filter((i) => i % 2 === 0)]]), right = page(await chat(c.url, ASK));
  const ask = async (url: string, body: object) => (await fetch(`${url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: ASK.prompt }], max_tokens: N, ...body }) })).text();
  const whole = JSON.parse(await ask(c.url, {}));
  assert.deepEqual(whole.choices[0], { index: 0, message: { role: 'assistant', content: right }, finish_reason: 'length' });
  assert.ok(whole.quorum.seat_calls.north > 0);
  const pieces = (await ask(c.url, { stream: true })).split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
  assert.equal(pieces.map((v) => v.choices[0].delta.content ?? '').join(''), right);
  const ends = await serve([], {}, { stops: [right.charCodeAt(3) - 33] }), short = JSON.parse(await ask(ends.url, {})), shown = short.choices[0].message.content;
  assert.equal(short.choices[0].finish_reason, 'stop');
  assert.ok(right.startsWith(shown)); assert.equal(short.usage.completion_tokens, shown.length);
  const liar = await serve([['b', ALL]], { b: 48 }, {}, 0.3);
  assert.equal(JSON.parse(await ask(liar.url, {})).choices[0].message.content, right);
  assert.ok(liar.server.status().machines[0].bad);
  assert.match(JSON.parse(await ask(c.url, { max_tokens: 160, messages: [{ role: 'user', content: 'x'.repeat(5000) }] })).error.message, /at most/);
  assert.deepEqual((await (await fetch(`${c.url}/v1/models`)).json()).data.map((m: { id: string }) => m.id), ['GLM-5.2']);
});
