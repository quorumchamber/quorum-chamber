import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import type { Replica } from '../src/floor/pool.ts';
import { signer } from '../src/keys.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { LING, chatTokens, introTokens, type Turn, type Words } from '../src/glm/chat.ts';
import type { FloorShape } from '../src/glm/floor.ts';
import { LiveGlm } from '../src/glm/live.ts';
import { packed } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime } from '../src/glm/runtime.ts';
import { GlmServer, type GlmServerOptions } from '../src/glm/server.ts';
import { keepSeat } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { Seat, type Runtime } from '../src/seat/server.ts';
import { serveFiles } from './published.ts';

// The small model with Ling-3.0's architecture, answering a conversation. Token 0-127 is a character, 150 on are the template's marks.
const at = (f: string) => readFileSync(new URL(`fixtures/ling-tiny/${f}`, import.meta.url)), s = JSON.parse(at('expected.json').toString()).shape as FloorShape, shape = { hidden: s.hidden, inter: s.inter };
const MARKS = ['<role>', '</role>', '<|role_end|>', '<think>', '</think>'], typed = (t: string) => [...t].map((c) => c.charCodeAt(0) % 128);
const words: Words = { encode: (t) => [150 + MARKS.indexOf(t)], encodeText: typed, stream: () => (i: number) => `${i} ` };
const SEATS = (s.layers - s.dense) * s.experts, ALL = Array.from({ length: SEATS }, (_, i) => i), PRICE = 2_000_000n, N = 9, INTRO = 'You are small.';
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
  tree = merkleTree(prints); dir = mkdtempSync(join(tmpdir(), 'ling-server-'));
  blobs.forEach((b, i) => keepSeat(dir, i, b));
  spare = new SpareSeats({ dir, prints: Buffer.concat(prints), root: tree.root, room: SEATS * seatBytes(shape), shape });
  live = await LiveGlm.open(from, { shape: s, mats: packed(from, { shape: s, dir: join(dir, 'floor') }) });
});
after(async () => { await Promise.all(closing.map((c) => c())); await spare.close(); site.close(); rmSync(dir, { recursive: true, force: true }); });

/** A server for the small model. `lies` is a machine that holds every seat and starts to answer wrong after that many calls. */
async function serve(more: Partial<GlmServerOptions> = {}, lies?: number) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, replicas: Replica[] = [];
  if (lies !== undefined) {
    const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
    const node = Keypair.generate().publicKey, r = await GlmRuntime.load({ name: LING.name, root: tree.root, seats: ALL, fetch: async (i) => ({ bytes: blobs[i], proof: tree.proof(i) }), shape });
    let n = 0;
    const runtime: Runtime = { name: r.name, seats: r.seats, has: (i) => r.has(i), expects: r.expects, vector: r.vector, answer: (i, x) => { const y = r.answer(i, x); if (y && n++ >= lies) y[5] ^= 0x40; return y; } };
    const seat = new Seat({ runtime, node, chain, pricePerMCalls: PRICE, creditMicro: 1_000n, latencyMs: 0, store: join(dir, `${node}.json`) });
    replicas.push({ address: node, authority: node, endpoint: await seat.listen(), seats: new Set(ALL), frontCount: 0, holdings: null, label: 'liar', calls: 0n, paid: 0n });
    closing.push(() => seat.close());
  }
  const server = new GlmServer({ live, words, stops: [], speech: LING, pool: { tab, sign: signer(session.secretKey), pricePerMCalls: PRICE, rateBp: 0, creditMicro: 1_000n, replicas, spare: spare.answer, crossCheck: 1 }, ...more });
  const url = await server.listen();
  closing.push(() => server.close());
  return { server, url };
}
const ask = async (url: string, messages: Turn[], maxTokens = N) => {
  const text = await (await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify({ messages, maxTokens }) })).text();
  const events = text.trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { event: a.slice(7), data: JSON.parse(b.slice(6)) as Record<string, any> }; });
  assert.equal(events.at(-1)!.event, 'done', text);
  let ids: number[] = [];
  for (const { event, data } of events) { if (event === 'word') ids.push(data.id); if (event === 'back') ids = ids.slice(0, data.words); }
  return { ids, ...events.find((e) => e.event === 'start')!.data as { read: number; known: number }, backs: events.filter((e) => e.event === 'back').length };
};
const user = (content: string): Turn => ({ role: 'user', content }), idle = async (v: GlmServer) => { while (v.status().queue) await new Promise((ok) => setTimeout(ok, 5)); };
/** What it says when nothing it read before is used again. */
const plain = async (turns: Turn[]) => (await live.say(chatTokens(words, [{ role: 'system', content: INTRO }, ...turns], LING), N, live.pool({ ...(await serve()).server.pool.o }))).tokens;

test('a conversation goes on from where it stands, and says what it would have said from the top', async () => {
  const { server, url } = await serve({ intro: INTRO }), intro = introTokens(words, INTRO, LING).length, first = [user('What is a quorum, and who sits in it?')];
  const a = await ask(url, first);
  assert.deepEqual([a.ids, a.known], [await plain(first), intro]);
  await idle(server);
  // The page sends the answer back as text. These letters stand for the same tokens.
  const said = String.fromCharCode(...a.ids.map((i) => i % 128)), same = a.ids.every((i) => i < 128), next = [...first, { role: 'assistant' as const, content: said }, user('And a seat?')];
  const b = await ask(url, next);
  assert.deepEqual(b.ids, await plain(next));
  assert.equal(b.known, same ? a.read + N - 1 : intro);
  await idle(server);
  // Somebody whose question only begins like it learns nothing about it, not even from what was read again.
  assert.equal((await ask(url, [user('What is a quorum, and who pays?')])).known, intro);
});

test('a machine caught lying is left out, and the words since are worked out again', async () => {
  const turns = [user('And who are you?')], want = await plain(turns);
  for (const lies of [0, 200, 260]) {
    const { url, server } = await serve({ intro: INTRO }, lies), got = await ask(url, turns);
    assert.deepEqual(got.ids, want, `lies after ${lies} calls`);
    assert.ok(got.backs > 0 && server.status().machines[0].bad, `caught after ${lies}`);
  }
});

test('conversations at once say what each says alone, and memory counts what the tables take', async () => {
  const { url, server } = await serve({ intro: INTRO, atOnce: 3 }), all = ['One quorum?', 'Two holders?', 'And your name?'].map((t) => [user(t)]);
  const got = await Promise.all(all.map((t) => ask(url, t)));
  for (const [i, t] of all.entries()) assert.deepEqual(got[i].ids, await plain(t));
  await idle(server);
  const small = await serve({ together: 1 }), [x, y] = await Promise.all([ask(small.url, all[0]), ask(small.url, all[1])]);
  assert.equal(x.ids.length + y.ids.length, 2 * N);
});
