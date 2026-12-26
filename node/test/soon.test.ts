// An answer that is begun while its asker is still at the keyboard: the same bits, never in anybody's way, and nothing lost
// when they type on.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomChamber } from './random-moe.ts';

let ch: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { ch = await randomChamber(); });
after(() => ch.close());

type Heard = [string, Record<string, unknown>][];
async function send(path: string, body: unknown, on?: (name: string, d: Record<string, unknown>) => void, signal?: AbortSignal): Promise<Heard> {
  const all: Heard = [], dec = new TextDecoder();
  let buf = '';
  try {
    const res = await fetch(`${ch.url}/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    assert.equal(res.status, 200, await (res.ok ? '' : res.text()));
    for await (const part of res.body!) {
      buf += dec.decode(part as Uint8Array, { stream: true });
      for (let cut; (cut = buf.indexOf('\n\n')) >= 0; buf = buf.slice(cut + 2)) {
        const m = /^event: (.*)\ndata: (.*)$/s.exec(buf.slice(0, cut))!;
        all.push([m[1], JSON.parse(m[2])]);
        on?.(...all.at(-1)!);
      }
    }
  } catch (e) { if (!signal?.aborted) throw e; }
  return all;
}
const of = (h: Heard, name: string) => h.filter(([n]) => n === name).map(([, d]) => d), one = (h: Heard, name: string) => of(h, name)[0];
const chat = (content: string, more: object = {}) => ({ messages: [{ role: 'user', content }], maxTokens: 40, temperature: 0.7, seed: 'soon', ...more });
const go = async (id: string) => (await fetch(`${ch.url}/v1/go`, { method: 'POST', body: JSON.stringify({ id }) })).json() as Promise<{ going: boolean }>;
const quiet = async () => { while (ch.floor.active.length) await new Promise((ok) => setTimeout(ok, 5)); };

test('begun early it is the same answer, and it counts as asked only once it was', async () => {
  const plain = one(await send('chat', chat('Who keeps the lamp?')), 'done');
  ch.floor.contexts.leave(0);
  const before = ch.floor.status().asking.most, seen: number[] = [];
  let went: Promise<{ going: boolean }> | null = null;
  const soon = await send('chat', chat('Who keeps the lamp?', { soon: 'aaaaaaaa' }), (name, d) => {
    if (name !== 'token') return;
    if (d.i === 3) { seen.push(ch.floor.status().asking.now); went = go('aaaaaaaa'); void went.then(() => seen.push(ch.floor.status().asking.now)); }
  });
  assert.equal(one(soon, 'done').fingerprint, plain.fingerprint);
  assert.deepEqual(await went, { going: true });
  assert.equal(seen[0], 0);
  assert.ok(seen[1] === 1 && ch.floor.status().asking.most >= Math.max(1, before));
  assert.deepEqual(await go('aaaaaaaa'), { going: false });
});

test('it is not begun while anybody is being answered, and whoever asks meanwhile gets their own answer', async () => {
  const plain = one(await send('chat', chat('Is the boat back?')), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  let second: Promise<Heard> | null = null, third: Promise<Heard> | null = null;
  const first = await send('chat', chat('A real question', { maxTokens: 60 }), (name, d) => { if (name === 'token' && d.i === 2) second = send('chat', chat('Not asked yet', { soon: 'bbbbbbbb' })); });
  assert.deepEqual((await second!).map(([n]) => n), ['busy']);
  assert.ok(one(first, 'done'));
  await quiet();
  const held = send('chat', chat('Not asked yet', { soon: 'bbbbbbbb', maxTokens: 60 }), (name, d) => { if (name === 'token' && d.i === 2) third = send('chat', chat('Is the boat back?')); });
  await held;
  assert.equal(one(await third!, 'done').fingerprint, plain);
});

test('typing on gives up the first answer, and nothing of the talk is read twice', async () => {
  const talk = [{ role: 'user', content: 'Tell me about the harbour and all of its boats, every one of them.' }], said = of(await send('chat', { ...chat(''), messages: talk, maxTokens: 60 }), 'token').map((t) => t.text).join('');
  const next = (q: string) => [...talk, { role: 'assistant', content: said }, { role: 'user', content: q }], plain = one(await send('chat', { ...chat(''), messages: next('And the red one, whose is it?') }), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  await send('chat', { ...chat(''), messages: talk, maxTokens: 60 });
  const kept = ch.floor.contexts.size, ac = new AbortController();
  // The proxy may tell of the first one's end late, so the second comes while it still goes on.
  let now: Promise<Heard> | null = null;
  await send('chat', { ...chat(''), messages: next('And the red'), soon: 'cccccccc', maxTokens: 200 }, (name, d) => {
    if (name === 'token' && d.i === 2) { now = send('chat', { ...chat(''), messages: next('And the red one, whose is it?'), soon: 'cccccccc' }); setTimeout(() => ac.abort(), 60); }
  }, ac.signal);
  const got = await now!, s = one(got, 'start') as { reused: number; promptTokens: number };
  assert.equal(one(got, 'done').fingerprint, plain);
  assert.ok(s.promptTokens - s.reused < 40, `${s.promptTokens - s.reused} of ${s.promptTokens} had to be read`);
  await quiet();
  assert.ok(ch.floor.contexts.size <= kept + 1);
});

test('left alone it stops, and a talk that would have to be read from the start waits for Ask', async () => {
  ch.floor.contexts.leave(0);
  const long = await send('chat', chat('word '.repeat(120), { soon: 'dddddddd' }));
  assert.match(String(one(long, 'error')?.message), /too much to read/);
  assert.equal(of(long, 'token').length, 0);
  const ac = new AbortController();
  await send('chat', chat('Nobody asks this', { soon: 'eeeeeeee', maxTokens: 400 }), (name, d) => { if (name === 'token' && d.i === 2) ac.abort(); }, ac.signal);
  await quiet();
  assert.equal(ch.floor.status().asking.now, 0);
  assert.equal((await fetch(`${ch.url}/v1/go`, { method: 'POST', body: '{"id":"no"}' })).status, 400);
  // A name the floor can't read must not turn it into a question somebody asked.
  assert.equal((await fetch(`${ch.url}/v1/chat`, { method: 'POST', body: JSON.stringify(chat('Nobody asks this', { soon: 'Not_A-Name' })) })).status, 400);
  assert.equal(ch.floor.active.length, 0);
});
