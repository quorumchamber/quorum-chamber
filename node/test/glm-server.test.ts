import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { Alphabet, Pen, Source, askedFor, formOf } from '../src/form.ts';
import { makeKey } from '../src/seat/key.ts';
import type { Replica } from '../src/floor/pool.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { FLASH, GLM54, chatTokens, introTokens, type Turn, type Words } from '../src/glm/chat.ts';
import type { FloorShape } from '../src/glm/floor.ts';
import { Filling } from '../src/glm/filling.ts';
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
async function serve(plan: [string, number[]][] = [], lie: Record<string, number> = {}, more: Partial<GlmServerOptions> = {}, crossCheck = 1, { credit = CREDIT, latencyMs = 0, patienceMs = undefined as number | undefined, copies = true } = {}) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, replicas: Replica[] = [], seats: Seat[] = [];
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  for (const [label, held] of plan) {
    const node = Keypair.generate().publicKey, r = await GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: held, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
    let n = 0;
    const runtime: Runtime = label in lie ? { name: r.name, seats: r.seats, has: (i) => r.has(i), expects: r.expects, vector: r.vector, answer: (i, x) => { const y = r.answer(i, x); if (y && n++ >= lie[label]) y[5] ^= 0x40; return y; } } : r;
    const seat = new Seat({ runtime, node, chain, pricePerMCalls: PRICE, creditMicro: credit, latencyMs, store: join(dir, `${node}.json`) });
    replicas.push({ address: node, authority: node, endpoint: await seat.listen(), seats: new Set(held), frontCount: 0, holdings: null, label, calls: 0n, paid: 0n }); seats.push(seat);
  }
  const server = new GlmServer({ live, words, stops: [], pool: { tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: credit, replicas, spare: copies ? spare.answer : undefined, patienceMs: patienceMs === undefined ? undefined : () => patienceMs, crossCheck, random: seeded(2), fetchExpert: async (i) => GlmRuntime.load({ name: 'GLM-5.2', root: tree.root, seats: [i], fetch: async (k) => ({ bytes: blobs[k], proof: tree.proof(k) }), shape }) }, ...more });
  const url = await server.listen();
  closing.push(() => server.close(), ...seats.map((v) => () => v.close()));
  return { server, url, replicas, seats, tab };
}
const seeded = (seed: number) => { let v = seed >>> 0; return () => ((v = (Math.imul(v ^ (v >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); };
type Event = { event: string; data: Record<string, any> };
const post = (url: string, body: unknown, signal?: AbortSignal) => fetch(`${url}/v1/chat`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), signal });
const events = (text: string): Event[] => text.trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { event: a.slice(7), data: JSON.parse(b.slice(6)) }; });
const chat = async (url: string, body: unknown) => events(await (await post(url, body)).text());
/** An asker has every word before the bill for them is settled, and one who left is noticed at the next word. */
async function idle(server: GlmServer) {
  for (let i = 0; i < 400 && server.status().queue; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual([server.status().queue, server.status().answering], [0, 0]);
}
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

/** Asks, and shuts `seat` down once this many words are on the page. */
async function leaving(url: string, seat: Seat, words: number) {
  const res = await post(url, ASK), text = new TextDecoder();
  let got = '', shut: Promise<unknown> | undefined;
  for await (const part of res.body!) { got += text.decode(part as Uint8Array, { stream: true }); if (!shut && got.split('event: word').length > words) shut = seat.close(); }
  await shut;
  return events(got);
}

test('a machine that is shut in the middle of an answer is answered for, and the words are the same', async () => {
  const right = page(await chat((await serve()).url, ASK));
  // This machine's own copies take over.
  const one = await serve([['north', ALL]], {}, {}, 0), a = await leaving(one.url, one.seats[0], 3), said = a.filter((e) => e.event === 'word');
  assert.equal(page(a), right);
  assert.equal(a.at(-1)!.event, 'done');
  assert.ok(said[0].data.by.north.length > 0 && !said[0].data.own.length, 'it answered the start');
  assert.ok(said.at(-1)!.data.own.length > 0 && !said.at(-1)!.data.by.north, 'and none of the end');
  for (const e of said) assert.deepEqual([...e.data.own, ...(e.data.by.north ?? [])].sort((x, y) => x - y), e.data.calls.flatMap((c: { seats: number[] }) => c.seats).sort((x: number, y: number) => x - y));
  await idle(one.server);
  assert.ok(one.server.pool.owed(one.replicas[0]) >= one.replicas[0].paid, 'what it answered is still owed');
  // With no copies here, the other holder of the seats does.
  const two = await serve([['north', ALL], ['south', ALL]], {}, {}, 0, { copies: false }), b = await leaving(two.url, two.seats[0], 3), end = b.filter((e) => e.event === 'word').at(-1)!;
  assert.equal(page(b), right);
  assert.deepEqual([Object.keys(end.data.by), end.data.own], [['south'], []]);
  // And with nobody else at all, the answer stops and says so.
  const alone = await serve([['north', ALL]], {}, {}, 0, { copies: false }), c = await leaving(alone.url, alone.seats[0], 3);
  assert.equal(c.at(-1)!.event, 'error');
});

test('a machine that hangs is waited for once, not at every layer, and is owed for an answer that comes late', async () => {
  const right = page(await chat((await serve()).url, ASK)), c = await serve([['slow', ALL]], {}, {}, 1, { latencyMs: 400, patienceMs: 60 }), t0 = performance.now(), a = await chat(c.url, ASK);
  assert.equal(page(a), right);
  assert.ok(performance.now() - t0 < 1_500, 'one wait, then a minute without it');
  assert.ok(a.filter((e) => e.event === 'word').every((e) => !e.data.by.slow));
  assert.ok(!a.some((e) => e.event === 'caught'));
  await new Promise((ok) => setTimeout(ok, 600));
  assert.ok(c.replicas[0].calls > 0n && c.replicas[0].paid === 0n, 'its late answer is on the bill');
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

/** What a conversation started from, and every word with how sure the model was of it. */
const told = (es: Event[]) => es.filter((e) => e.event === 'word').map((e) => [e.data.id, e.data.chance]), knew = (es: Event[]) => es.find((e) => e.event === 'start')!.data.known as number;

test('the next question goes on from the answer before it, and the words are those of reading it all', async () => {
  const a = await serve([], {}, { intro: INTRO }), b = await serve([], {}, { intro: INTRO, keep: false }), said = async (ask: Turn) => told(await chat(b.url, { messages: [ask], maxTokens: N })).map(([id]) => id as number);
  // A question this small model answers in letters alone: nobody can write one of the template's marks back to it.
  let ask: Turn = { role: 'user', content: '' };
  for (const text of ['What is a quorum? ', 'Who runs Quorum? ', 'Where is Quorum? ', 'Is Quorum full? ', 'Why Quorum? ']) { ask = { role: 'user', content: text.repeat(6) }; if ((await said(ask)).every((id) => id < 90)) break; }
  assert.ok((await said(ask)).every((id) => id < 90));
  const intro = introTokens(words, INTRO).length, asked = chatTokens(words, [{ role: 'system', content: INTRO }, ask]).length, first = await chat(a.url, { messages: [ask], maxTokens: N });
  assert.equal(knew(first), intro);
  // Letters that are read as the words it said: `letter` writes one, `encodeText` reads another.
  const answer = told(first).map(([id]) => String.fromCharCode(90 + (id as number))).join(''), more = (content: string) => ({ messages: [ask, { role: 'assistant', content }, { role: 'user', content: 'And who counts?' }], maxTokens: N });
  // Everything up to the answer was read, and the answer but for its last word. One written down differently is read again.
  for (const [content, known] of [[answer, asked + N - 1], ['Many.', asked]] as const) {
    const kept = await chat(a.url, more(content)), whole = await chat(b.url, more(content)), again = await chat(a.url, more(content));
    assert.deepEqual(told(kept), told(whole), 'to the last bit');
    assert.deepEqual([knew(kept), knew(whole)], [known, intro]);
    assert.deepEqual(told(again), told(whole));
    assert.ok(knew(again) > known);
    await chat(a.url, { messages: [ask], maxTokens: N });
  }
  assert.ok(a.server.served.known > 6 * asked);
});

test('a program\'s instructions are read once, and nobody finds out a letter of what somebody else asked', async () => {
  const system = { role: 'system', content: 'Answer like a clerk of the court. '.repeat(4) }, c = await serve(), one = (content: string, turns: object[] = []) => chat(c.url, { messages: [...turns, { role: 'user', content }], maxTokens: 2 });
  const read = chatTokens(words, [system as { role: 'system'; content: string }]).length - 3 + 1;
  assert.equal(knew(await one('Is the hall full?', [system])), 0);
  assert.equal(knew(await one('Who is late?', [system])), read, 'the instructions and the mark after them');
  const app = await (await fetch(`${c.url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ messages: [system, { role: 'user', content: 'Who spoke?' }], max_tokens: 2 }) })).json() as { usage: { prompt_tokens_details: { cached_tokens: number } } };
  assert.equal(app.usage.prompt_tokens_details.cached_tokens, read);
  assert.equal(knew(await one('My word is swordfish')), 0);
  assert.equal(knew(await one('My word is swordfisherman')), 0);
  assert.equal(knew(await one('My word is s')), 0);
  assert.equal(knew(await one('Another', [{ role: 'system', content: system.content.slice(0, -3) }])), 0);
});

test('what a holder worked out is read again next time, and what our own machines did is not', async () => {
  const ask = { role: 'user', content: 'What is a quorum? '.repeat(4) }, held = await serve([['north', ALL]]), ours = await serve([['east', ALL]], {}, { ours: true });
  for (const [c, known] of [[held, false], [ours, true]] as const) {
    const first = await chat(c.url, { messages: [ask], maxTokens: 2 }), next = await chat(c.url, { messages: [ask, { role: 'assistant', content: page(first) }, { role: 'user', content: 'Why?' }], maxTokens: 2 });
    assert.equal(knew(next) > 0, known);
  }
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
  // It leaves at the first word it sees.
  const gone = post(c.url, { prompt: 'x', maxTokens: 150 }, leave.signal).then(async (r) => { for await (const part of r.body!) if (new TextDecoder().decode(part as Uint8Array).includes('event: word')) leave.abort(); return 'stayed'; }).catch(() => 'left');
  for (const es of await Promise.all([chat(c.url, ASK), chat(c.url, ASK)])) assert.equal(page(es), alone);
  assert.equal(await gone, 'left');
  await idle(c.server);
});

test('it refuses what it cannot answer, in plain words', async () => {
  const c = await serve([], {}, { longest: 40 });
  for (const [body, why] of [['{', /must be JSON/], [{}, /need a role and some text/], [{ messages: [{ role: 'assistant', content: 'hi' }] }, /last one is the user's/], [{ messages: [{ role: 'boss', content: 'hi' }] }, /need a role/], [{ prompt: 'x'.repeat(60), maxTokens: 4 }, /66 tokens; this conversation can be 36/]] as const) {
    const r = await post(c.url, body);
    assert.equal(r.status, 400); assert.match((await r.json()).error, why);
  }
  assert.equal((await fetch(`${c.url}/nothing`)).status, 404);
  assert.deepEqual(await (await fetch(`${c.url}/healthz`)).json(), { ok: true, phase: 'ready' });
});

test('a model that thinks first has its thoughts told apart from its answer, also after a machine is caught', async () => {
  const ids = chatTokens(words, [{ role: 'user', content: ASK.prompt }], GLM54), plain = await live.say(ids, 14, (await serve()).server.pool), said = plain.tokens;
  // The small model has no idea of thinking: the mark that ends it is a letter it says anyway, some words in.
  const at = said.findIndex((t, i) => i >= 3 && said.indexOf(t) === i), shut: Words = { ...words, encode: (t) => (t === '</think>' ? [said[at]] : words.encode(t)) };
  assert.ok(at >= 3 && at < 10);
  const thought = said.slice(0, at).map(letter).join(''), answer = said.slice(at + 1).map(letter).join(''), more = { speech: GLM54, words: shut }, body = { ...ASK, maxTokens: 14 };
  const honest = await serve([['north', ALL]], {}, more), liar = await serve([['b', ALL]], { b: 48 }, more, 0.3), told = (es: Event[], thinking: boolean) => es.reduce((t, e) => {
    if (e.event === 'back') return thinking ? e.data.thought : e.data.text;
    return e.event === 'word' && !!e.data.thinking === thinking ? t + e.data.text : t;
  }, '');
  for (const c of [honest, liar]) {
    const es = await chat(c.url, body);
    assert.deepEqual([told(es, true), told(es, false)], [thought, answer]);
    assert.equal(es.some((e) => e.event === 'back'), c === liar);
  }
  const ask = async (url: string, more: object) => (await fetch(`${url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'glm-5.4', messages: [{ role: 'user', content: ASK.prompt }], max_tokens: 14, ...more }) })).text();
  const whole = JSON.parse(await ask(honest.url, {})), pieces = (await ask(honest.url, { stream: true })).split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)).choices[0].delta);
  assert.deepEqual(whole.choices[0].message, { role: 'assistant', content: answer, reasoning_content: thought });
  assert.deepEqual(['reasoning_content', 'content'].map((k) => pieces.map((d) => d[k] ?? '').join('')), [thought, answer]);
  // Through the site's own name the same answer comes in pieces its host sends on one by one.
  const bySite = await (await fetch(`${honest.url}/site/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'glm-5.4', messages: [{ role: 'user', content: ASK.prompt }], max_tokens: 14, stream: true }) })).text();
  const padded = bySite.split(/(?<=data: [^\n]*\n\n)/).filter(Boolean);
  assert.equal(padded.flatMap((x) => x.split('\n').filter((l) => l.startsWith('data: {'))).map((l) => JSON.parse(l.slice(6)).choices[0].delta.content ?? '').join(''), answer);
  for (const x of padded) assert.ok(Buffer.byteLength(x) >= 4096, x.slice(0, 40));
  assert.equal(honest.server.status().model, 'GLM-5.4');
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

const FOUR = ['What is a quorum?', 'Who holds seat nine?', 'Name a small bird', 'a'].map((prompt) => ({ prompt, maxTokens: N }));
/** Every machine's own count of the calls it answered is what the floor owes it, and the last voucher covers all of it. */
function billed({ replicas, seats, tab, server }: Awaited<ReturnType<typeof serve>>) {
  replicas.forEach((r, i) => {
    const l = seats[i].ledgers.get(tab.toBase58())!;
    assert.equal(l.calls, r.calls);
    assert.equal(l.best!.cumulative, server.pool.owed(r));
  });
}

test('four people are answered together, each with the words they would have had alone', async (t) => {
  const plan: [string, number[]][] = [['north', ALL.filter((i) => i % 2 === 0)], ['south', ALL.filter((i) => i % 2 === 1)]], far = { latencyMs: 20 };
  const one = await serve(plan, {}, { atOnce: 1 }, 0, far), all = await serve(plan, {}, {}, 0, far), alone: Event[][] = [];
  const t0 = performance.now();
  for (const ask of FOUR) alone.push(await chat(one.url, ask));
  const t1 = performance.now(), four = await Promise.all(FOUR.map((ask) => chat(all.url, ask))), t2 = performance.now();
  t.diagnostic(`seats 20 ms away: ${Math.round(t1 - t0)} ms one after another, ${Math.round(t2 - t1)} ms together`);
  four.forEach((es, i) => {
    assert.equal(page(es), page(alone[i]));
    assert.deepEqual(es.find((e) => e.event === 'queue')!.data, { position: 0 });
    // Each word names the seats of its own conversation, not of another's.
    for (const e of es.filter((v) => v.event === 'word')) assert.deepEqual([...e.data.own, ...Object.values(e.data.by as Record<string, number[]>).flat()].sort(), e.data.calls.flatMap((c: { seats: number[] }) => c.seats).sort());
  });
  await idle(all.server);
  assert.equal(all.server.served.chats, 4);
  assert.equal(all.server.served.held, all.replicas.reduce((n, r) => n + Number(r.calls), 0));
  billed(all);
});

test('together they never owe a machine more than its credit', async () => {
  const c = await serve([['all', ALL]], {}, {}, 0, { credit: 2n * 20n }), right = await serve(); // twenty calls, and a request may ask sixteen
  const [four, want] = await Promise.all([Promise.all(FOUR.map((ask) => chat(c.url, ask))), Promise.all(FOUR.map((ask) => chat(right.url, ask)))]);
  assert.deepEqual(four.map(page), want.map(page));
  await idle(c.server);
  billed(c);
});

test('a machine caught in one conversation is taken back in the others, and is not paid again', async () => {
  const c = await serve([['b', ALL]], { b: 0 }, {}, 0), b = c.replicas[0], ids = chatTokens(words, [{ role: 'user', content: ASK.prompt }]), heard: string[] = [];
  Object.assign(c.server.pool.o, { probation: 0 });
  const quiet = c.server.pool.talk((e) => { if (e.kind === 'caught') heard.push(`caught ${e.replica}`); if (e.kind === 'rewind') heard.push(`back to ${e.to}`); }), checking = c.server.pool.talk();
  Object.assign(checking.o, { crossCheck: 1 });
  let found: Promise<unknown> | undefined;
  const said = await live.say(ids, 14, quiet, (_, i) => { if (i === 3) found ??= checking.experts(s.dense, [0], Float64Array.from({ length: s.hidden }, (_, k) => Math.sin(k))).catch((e: Error) => e.message); });
  assert.equal(await found, 'b answered seat 0 wrong');
  const paid = b.paid;
  assert.deepEqual(heard, ['caught b', 'back to 0']);
  assert.deepEqual(said.tokens, (await live.say(ids, 14, (await serve()).server.pool)).tokens);
  await c.server.pool.settle();
  assert.equal(b.paid, paid);
});

test('a conversation waits when there is no memory left for what it may hold', async () => {
  const size = chatTokens(words, [{ role: 'user', content: FOUR[0].prompt }]).length + N, c = await serve([], {}, { together: size + 5 }), first = chat(c.url, FOUR[0]);
  while (!c.server.status().answering) await new Promise((r) => setTimeout(r, 1));
  const rest = FOUR.slice(1).map((ask) => chat(c.url, ask)), many: number[] = [], look = setInterval(() => many.push(c.server.status().answering), 1);
  const es = await Promise.all([first, ...rest]);
  clearInterval(look);
  assert.ok(Math.max(...many) === 1, `${Math.max(...many)} at once`);
  assert.deepEqual(es.map((e) => e.filter((v) => v.event === 'queue').length > 1), [false, false, true, true]);
  assert.ok(es.every((e) => page(e).length === N));
});

/** An answer long enough for the small model to start repeating itself, which is what a guess needs. */
const REFRAIN = { prompt: '$', maxTokens: 100 }, wordsOf = (es: Event[]) => es.filter((e) => e.event === 'word').map((e) => [e.data.i, e.data.id, e.data.chance]);
const callsOf = (es: Event[]) => es.filter((e) => e.event === 'word').reduce((n, e) => n + e.data.calls.reduce((m: number, c: { seats: number[] }) => m + c.seats.length, 0), 0);

test('words that were guessed are the ones it would have said, in fewer trips to the seats', async (t) => {
  const plan: [string, number[]][] = [['north', ALL.filter((i) => i % 2 === 0)], ['south', ALL.filter((i) => i % 2 === 1)]], far = { latencyMs: 20 };
  const one = await serve(plan, {}, { ahead: 0 }, 0, far), more = await serve(plan, {}, {}, 0, far);
  const t0 = performance.now(), a = await chat(one.url, REFRAIN), t1 = performance.now(), b = await chat(more.url, REFRAIN), t2 = performance.now();
  assert.deepEqual(wordsOf(b), wordsOf(a), 'every word, and how sure the model was of it');
  await Promise.all([idle(one.server), idle(more.server)]);
  const { passes, tried, right } = more.server.served;
  t.diagnostic(`seats 20 ms away, ${REFRAIN.maxTokens} words: ${Math.round(t1 - t0)} ms a word at a time, ${Math.round(t2 - t1)} ms in ${passes} passes; ${right} of ${tried} guesses right, ${callsOf(a)} -> ${callsOf(b)} calls`);
  assert.ok(right > 0); assert.equal(passes, REFRAIN.maxTokens - 1 - right); // the first word comes out of the prompt
  assert.equal(one.server.served.tried, 0);
  // A guess is paid for whether it was right or not, and every call is shown to the asker.
  assert.equal(more.server.served.held, more.replicas.reduce((n, r) => n + Number(r.calls), 0));
  assert.equal(callsOf(b) - callsOf(a), (tried - right) * s.called * (s.layers - s.dense));
  billed(more);
});

test('a guess stops where the model stops, and at the longest answer asked for', async () => {
  const c = await serve([], {}, { ahead: 0 }), whole = page(await chat(c.url, REFRAIN));
  for (const stop of new Set([...whole].map((w) => w.charCodeAt(0) - 33))) {
    const es = await chat((await serve([], {}, { stops: [stop] })).url, REFRAIN);
    assert.equal(page(es), whole.slice(0, whole.indexOf(letter(stop))));
    assert.equal(es.at(-2)!.data.stop, true);
  }
  for (let n = 20; n < 60; n += 3) assert.equal(page(await chat((await serve()).url, { ...REFRAIN, maxTokens: n })), whole.slice(0, n));
});

test('a machine that lies inside a guess is caught, and the words come out right', async () => {
  const right = page(await chat((await serve([], {}, { ahead: 0 })).url, REFRAIN)), per = s.called * (s.layers - s.dense);
  let inside = 0;
  for (const word of [20, 30, 40, 50]) {
    const c = await serve([['b', ALL]], { b: word * per }, {}, 1), es = await chat(c.url, REFRAIN);
    assert.ok(es.some((e) => e.event === 'caught'));
    assert.equal(page(es), right);
    await idle(c.server);
    if (c.server.served.right) inside++;
  }
  assert.ok(inside > 0);
});

test('a holder\'s app goes before the others and may ask for longer answers, until its share of the day is used', async () => {
  const { server, url, replicas } = await serve([['north', [0, 1, 2, 3]]], {}, { atOnce: 1, tokensADay: 480, longest: 1_500 }), own = Keypair.generate();
  replicas[0].nodeKey = own.publicKey;
  const key = await makeKey(own.publicKey.toBytes(), signer(own.secretKey)), order: string[] = [];
  const ask = async (who: string, most: number, bearer?: string) => {
    const r = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], max_tokens: most }) });
    order.push(who);
    return { status: r.status, body: (await r.json()) as { usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } } };
  };
  const left = async () => ((await (await fetch(`${url}/v1/key`, { headers: { authorization: `Bearer ${key}` } })).json()) as { seats: number; of: number; day: { tokens: number; used: number; left: number } });
  assert.deepEqual([(await left()).day.tokens, (await left()).seats, (await left()).of], [480 * 4 / SEATS, 4, SEATS]);
  const waiting = async (n: number) => { while (server.status().queue < n) await new Promise((ok) => setImmediate(ok)); }, first = ask('first', 160);
  await waiting(1);
  const second = ask('second', 3);
  await waiting(2);
  const holder = ask('holder', 3, key);
  const [a, b, c] = await Promise.all([first, second, holder]);
  assert.deepEqual(order, ['first', 'holder', 'second']);
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200]);
  assert.equal((await left()).day.used, c.body.usage.total_tokens);
  const long = await ask('holder', 400, key);
  assert.equal(long.body.usage.completion_tokens, 400, 'everybody else stops at 160');
  assert.equal((await left()).day.left, 0);
  assert.equal((await ask('holder', 400, key)).body.usage.completion_tokens, 160, 'after the share it is an app like any other');
  await idle(server);
});

// Ninety letters of which JSON can be made, one a token. The small model has no idea of forms, so all that is right about its answers the form does.
const LETTERS = '{}"[]:,.-?\\ \n\'/()_+@#!$%&*=;' + '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', DONE = 90, idOf = (c: string) => LETTERS.indexOf(c);
const spelled = {
  encode: (t: string) => (t === '</think>' ? [95] : MARKS.includes(t) ? [90 + MARKS.indexOf(t)] : [...t].map(idOf)), encodeText: (t: string) => [...t].map((c) => Math.max(0, idOf(c))),
  stream: () => (i: number) => LETTERS[i] ?? '', bytesOf: (i: number) => Buffer.from(LETTERS[i] ?? ''), size: 96, marks: [90, 91, 92, 93, 94, 95],
};
const FORM = { type: 'array', minItems: 2, items: { type: 'object', properties: { who: { type: 'string', maxLength: 6 }, owes: { type: 'integer' }, paid: { enum: ['yes', 'not yet'] } } } };
const FILL = { prompt: 'Ana owes 1,280 and Bo paid 40 yesterday.', form: FORM, maxTokens: 150 }, filling = { words: spelled, stops: [DONE] };
/** The same answer with one question to the model a token: every time the whole of it is read again, and one more is asked for. */
async function oneByOne(prompt: number[], about: string, n: number, pool: Parameters<typeof live.say>[2]) {
  const abc = new Alphabet(spelled, [DONE]);
  let pen = new Pen(formOf(FORM), abc, new Source(about));
  const said: number[] = [];
  while (said.length < n) {
    const f = new Filling(pen, n - said.length, [DONE]), { tokens: [next] } = await live.say([...prompt, ...said], 1, pool, undefined, [DONE], undefined, undefined, { form: f });
    if (next === DONE) break;
    said.push(next); pen = (f as unknown as { at: { pen: Pen }[] }).at[1].pen;
  }
  return said.map((i) => LETTERS[i]).join('');
}
const asForm = [{ role: 'user' as const, content: `${FILL.prompt}\n\n${askedFor(FORM)}` }];

test('a form is filled in with the words of asking a token at a time, in fewer trips', async (t) => {
  const plan: [string, number[]][] = [['north', ALL.filter((i) => i % 2 === 0)], ['south', ALL.filter((i) => i % 2 === 1)]];
  const c = await serve(plan, {}, filling, 0), es = await chat(c.url, FILL), rows = JSON.parse(page(es)), { data: done } = es.at(-1)!, said = es.filter((e) => e.event === 'word');
  assert.ok(rows.length >= 2);
  for (const r of rows) { assert.deepEqual(Object.keys(r), ['who', 'owes', 'paid']); assert.ok([...r.who].length <= 6 && Number.isInteger(r.owes) && ['yes', 'not yet'].includes(r.paid)); }
  assert.equal(page(es), await oneByOne(chatTokens(spelled, asForm), FILL.prompt, 150, (await serve()).server.pool));
  t.diagnostic(`${done.words} tokens, ${done.given} of them the form's, in ${done.passes} trips; ${done.right} of ${done.tried} guesses right`);
  assert.equal(said.filter((e) => e.data.given && !e.data.stop).length, done.given);
  assert.ok(done.given > done.words / 2 && done.passes < done.words - done.given + 2, 'what the form knows costs no trip');
  await idle(c.server);
  // The question is counted without the beginning of the answer, and nothing is worked out that isn't billed.
  assert.equal(es.find((e) => e.event === 'start')!.data.read, chatTokens(spelled, asForm).length);
  billed(c);
});

test('a machine caught in a form takes the form back with it, and the answer is the same', async () => {
  const right = page(await chat((await serve([], {}, filling)).url, FILL)), per = s.called * (s.layers - s.dense);
  let undone = 0;
  for (const word of [2, 70, 100, 130, 160]) for (const rate of [1, 0.3]) {
    const es = await chat((await serve([['b', ALL]], { b: word * per }, filling, rate)).url, FILL);
    assert.equal(page(es), right);
    undone += es.filter((e) => e.event === 'back' && e.data.words > 0).length;
    assert.equal(es.at(-1)!.data.given, es.filter((e) => e.event === 'word' && e.data.given && !e.data.stop).length - gone(es));
  }
  assert.ok(undone > 0, 'some went back into the middle of the answer');
});
/** Given tokens that were taken back again. */
const gone = (es: Event[]) => { let n = 0; const has: boolean[] = []; for (const e of es) { if (e.event === 'word' && !e.data.stop) has.push(!!e.data.given); if (e.event === 'back') n += has.splice(e.data.words).filter(Boolean).length; } return n; };

test('a form is closed when the answer has no more room, and an app is told', async () => {
  const c = await serve([], {}, filling), ask = async (url: string, max_tokens: number, more = {}) => {
    const r = await fetch(`${url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: FILL.prompt }], max_tokens, response_format: { type: 'json_schema', json_schema: { name: 'owed', schema: { ...FORM, minItems: 0 } } }, ...more }) });
    return { status: r.status, body: await r.json() };
  };
  let long = 0;
  for (const n of [90, 120, 200, 480]) {
    const { body } = await ask(c.url, n), [{ message, finish_reason }] = body.choices;
    assert.ok(Array.isArray(JSON.parse(message.content)), message.content);
    assert.ok(body.usage.completion_tokens <= n && body.quorum.given > 0);
    if (finish_reason === 'length') long++;
  }
  assert.ok(long > 0, 'one of them had no room for all it wanted to say');
  const little = await ask(c.url, 5);
  assert.deepEqual([little.status, little.body.error.param], [400, 'max_tokens']); assert.match(little.body.error.message, /at least \d+ tokens/);
  const odd = await ask(c.url, 90, { response_format: { type: 'json_schema', json_schema: { schema: { type: 'string', pattern: 'a+' } } } });
  assert.deepEqual([odd.status, odd.body.error.code], [400, 'invalid_schema']);
  // A tokenizer that can't tell what its tokens are made of can't fill anything in.
  assert.equal((await ask((await serve()).url, 90)).body.error.code, 'unsupported_parameter');
});

test('a model that thinks first fills in the form after that, and thinks no longer than there is room for', async () => {
  for (const [name, lie] of [['north', {}], ['b', { b: 300 }]] as const) for (const maxTokens of [400, 280]) {
    const es = await chat((await serve([[name, ALL]], lie, { ...filling, speech: GLM54 }, 0.5)).url, { ...FILL, maxTokens }), answer = es.reduce((t, e) => (e.event === 'back' ? e.data.text : e.event === 'word' && !e.data.thinking ? t + e.data.text : t), '');
    const rows = JSON.parse(answer);
    assert.ok(rows.length >= 2 && Object.keys(rows[0]).join() === 'who,owes,paid', answer);
    const thinking = es.filter((e) => e.event === 'word' && e.data.thinking).length;
    assert.ok(thinking > 0);
    if (name === 'north') assert.ok(thinking <= maxTokens / 2 + 1);
  }
});

test('an app that offers functions has them read in GLM-4.7-Flash\'s template, and one that wants a call gets its answer begun with one', async () => {
  const c = await serve([['north', ALL]], {}, { speech: FLASH }), messages: Turn[] = [{ role: 'user', content: 'Oslo?' }];
  const tools = [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }];
  const ask = async (more: object) => (await fetch(`${c.url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ messages, tools, max_tokens: 20, seed: 3, ...more }) })).json();
  const begun = (ids: number[]) => ids.map(letter).join(''), mark = words.encode('<tool_call>');
  for (const [choice, lead] of [['auto', []], ['required', mark], [{ type: 'function', function: { name: 'get_weather' } }, [...mark, ...words.encodeText('get_weather')]]] as const) {
    const got = await ask({ tool_choice: choice });
    assert.equal(got.usage.prompt_tokens, chatTokens(words, messages, FLASH, tools).length, 'the functions are read with the question');
    assert.equal(got.usage.completion_tokens, 20);
    assert.ok(got.choices[0].message.content.startsWith(begun([...lead])), JSON.stringify(choice));
  }
  const short = await (await fetch(`${c.url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ messages, tools, max_tokens: 5, tool_choice: { type: 'function', function: { name: 'get_weather' } } }) })).json();
  assert.equal(short.error.param, 'max_tokens');
  await idle(c.server);
});
