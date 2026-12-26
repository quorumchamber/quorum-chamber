// A text that is read before its question is asked: the answer keeps every bit, and nobody who is waiting pays for it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Early } from '../src/real/early.ts';
import { Session } from '../src/real/moe.ts';
import { C, randomChamber } from './random-moe.ts';

let ch: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { ch = await randomChamber(); });
after(() => ch.close());

type Heard = [string, Record<string, unknown>][];
async function send(path: string, body: unknown, on?: (name: string, d: Record<string, unknown>) => void, signal?: AbortSignal): Promise<Heard> {
  const res = await fetch(`${ch.url}/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  assert.equal(res.status, 200, await (res.ok ? '' : res.text()));
  const all: Heard = [], dec = new TextDecoder();
  let buf = '';
  for await (const part of res.body!) {
    buf += dec.decode(part as Uint8Array, { stream: true });
    for (let cut; (cut = buf.indexOf('\n\n')) >= 0; buf = buf.slice(cut + 2)) {
      const m = /^event: (.*)\ndata: (.*)$/s.exec(buf.slice(0, cut))!;
      all.push([m[1], JSON.parse(m[2])]);
      on?.(...all.at(-1)!);
    }
  }
  return all;
}
const of = (h: Heard, name: string) => h.filter(([n]) => n === name).map(([, d]) => d), one = (h: Heard, name: string) => of(h, name)[0];
const PAGE = Array.from({ length: 60 }, (_, i) => `line ${i} of it`).join('\n').slice(0, 300), Q = '\n\nWho is it about?';
const chat = (content: string, more: object = {}) => ({ messages: [{ role: 'user', content }], maxTokens: 12, temperature: 0.7, seed: 'early', ...more });
const early = (id: string, content: string) => ({ id, messages: [{ role: 'user', content }] });

test('a page read before Ask gives the same answer, with only the question left to read', async () => {
  const plain = await send('chat', chat(PAGE + Q));
  ch.floor.contexts.leave(0);
  const read = await send('early', early('aaaaaaaa', PAGE)), r = of(read, 'read');
  assert.deepEqual(one(read, 'done'), { all: true });
  assert.ok(r.length > 3 && r.every((x, i) => !i || (x.got as number) > (r[i - 1].got as number)), 'it says how far it is');
  assert.equal(r.at(-1)!.got, r[0].of);
  const quick = await send('chat', chat(PAGE + Q, { early: 'aaaaaaaa' })), s = one(quick, 'start') as { early: number; reused: number; promptTokens: number };
  assert.equal(s.early, r[0].of);
  assert.equal(s.reused, s.early);
  assert.ok(s.promptTokens - s.early < 60, `${s.promptTokens - s.early} left to read`);
  assert.equal(one(quick, 'done').fingerprint, one(plain, 'done').fingerprint);
  assert.equal(of(quick, 'token').map((t) => t.id).join(), of(plain, 'token').map((t) => t.id).join());
  assert.equal(ch.floor.early.tokens, 0, 'and nothing is kept twice');
});

test('typing on, changing the text and asking in the middle of it all lead to the same bits', async () => {
  const other = PAGE.replace('line 14', 'word 14') + Q, plain = one(await send('chat', chat(other)), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  await send('early', early('bbbbbbbb', PAGE.slice(0, 180)));
  const more = of(await send('early', early('bbbbbbbb', PAGE)), 'read');
  assert.ok((more[0].got as number) > 150, 'it goes on from where it was');
  const changed = of(await send('early', early('bbbbbbbb', other)), 'read')[0].got as number;
  assert.ok(changed > 100 && changed < (more.at(-1)!.got as number), 'it keeps what stands before the change');
  // Asked in the middle: a fresh text, and the question comes with its first part read.
  ch.floor.contexts.leave(0);
  let asked: Promise<Heard> | null = null;
  const half = await send('early', early('cccccccc', other), (name, d) => { if (name === 'read' && (d.got as number) > 0) asked ??= send('chat', chat(other, { early: 'cccccccc' })); });
  const got = await asked!;
  assert.deepEqual(one(half, 'done'), { all: false });
  const begun = one(got, 'start') as { early: number; reused: number; promptTokens: number };
  assert.ok(begun.early > 0 && begun.early < begun.promptTokens - 20, 'only what was read by then counts');
  assert.equal(of(got, 'prefill').reduce((n, d) => n + (d.tokens as number), begun.reused), begun.promptTokens, 'and the rest is heard of as it is read');
  assert.equal(one(got, 'done').reused, begun.reused);
  assert.equal(one(got, 'done').fingerprint, plain);
  assert.equal(one(await send('chat', chat(other, { early: 'bbbbbbbb' })), 'done').fingerprint, plain);
});

test('a second question goes on from the talk before it', async () => {
  const first = await send('chat', chat('Tell me something.')), said = of(first, 'token').map((t) => t.text).join('');
  const talk = (content: string) => [{ role: 'user', content: 'Tell me something.' }, { role: 'assistant', content: said }, { role: 'user', content }];
  const long = PAGE.slice(0, 220);
  const read = of(await send('early', { id: 'dddddddd', messages: talk(long) }), 'read');
  assert.ok((read[0].got as number) > 0);
  const done = one(await send('chat', { ...chat(''), messages: talk(long + Q), early: 'dddddddd' }), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  assert.equal(one(await send('chat', { ...chat(''), messages: talk(long + Q) }), 'done').fingerprint, done);
});

test('what cannot be read early is said, and the question is answered all the same', async () => {
  for (const body of [{}, { id: 'x', messages: [] }, { id: 'aaaaaaaa', messages: [{ role: 'assistant', content: 'a b' }] }, { id: 'aaaaaaaa', messages: [{ role: 'user', content: 'a '.repeat(1999) }] }]) {
    const res = await fetch(`${ch.url}/v1/early`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(res.status, 400);
    assert.ok(((await res.json()) as { error: string }).error);
  }
  const res = await fetch(`${ch.url}/v1/early`, { method: 'POST', body: JSON.stringify(early('eeeeeeee', 'word')) });
  assert.deepEqual(await res.json(), { got: 0, of: 0 });
  const s = one(await send('chat', chat('Hello there.', { early: 'eeeeeeee' })), 'start');
  assert.equal(s.early, undefined);
});

const small = (busy: () => boolean = () => false, o: { most?: number; together?: number; ttlMs?: number } = {}) => {
  const gates: (() => void)[] = [];
  const e = new Early({
    start: () => new Session(C), busy, ...o,
    read: async (s, tokens, enough, landed) => {
      for (const t of tokens) {
        if (enough()) return;
        await new Promise<void>((r) => gates.push(r));
        s.tokens.push(t); s.pos++; landed();
      }
    },
  });
  const soon = () => new Promise((r) => setImmediate(r));
  /** Lets this many tokens land. */
  const land = async (n: number) => { while (n-- > 0) { for (let k = 0; !gates.length && k < 9; k++) await soon(); assert.ok(gates.length, 'nothing is being read'); gates.shift()!(); await soon(); } };
  return { e, land };
};

test('it makes way for people who wait, and holds only so many', async () => {
  let busy = false;
  const { e, land } = small(() => busy, { most: 2, together: 2 }), got: number[] = [];
  const a = e.read('a', [1, 2, 3, 4], (n) => got.push(n));
  await land(2);
  busy = true;
  await land(1);
  assert.equal(await a, false);
  assert.deepEqual(got, [0, 1, 2, 3]);
  assert.equal(await e.read('b', [1], () => {}), false, 'nothing new is started meanwhile');
  busy = false;
  const rest = e.read('a', [1, 2, 3, 4], (n) => got.push(n));
  await land(1);
  assert.equal(await rest, true);
  const b = e.read('b', [5, 6], () => {}), c = e.read('c', [7, 8], () => {});
  assert.equal(e.going, 2, 'the one that was done made room');
  assert.equal(await e.read('d', [9], () => {}), false, 'two at the same time');
  assert.equal(e.tokens, 4);
  e.clear();
  assert.equal(e.tokens, 0);
  await land(2);
  assert.equal(await b, false);
  assert.equal(await c, false);
  assert.equal(await e.take('b'), null);
});

test('a newer text stops the one before it, and a page that is closed stops too', async () => {
  const { e, land } = small();
  const a = e.read('a', [1, 2, 3], () => {}), b = e.read('a', [1, 9], () => {}), c = e.read('a', [1, 2, 8], () => {});
  await land(1);
  assert.equal(await a, false);
  assert.equal(await b, false);
  await land(2);
  assert.equal(await c, true);
  assert.deepEqual((await e.take('a'))!.tokens, [1, 2, 8]);
  let gone = false;
  const d = e.read('d', [1, 2, 3], () => {}, () => gone);
  await land(1);
  gone = true;
  await land(1);
  assert.equal(await d, false);
  assert.deepEqual((await e.take('d'))!.tokens, [1, 2]);
});

test('a text that only goes on is read on without a stop, by whoever asked last', async () => {
  let runs = 0, busy = false;
  const { e, land } = small(() => busy), says: string[] = [], say = (who: string) => (n: number) => says.push(`${who}${n}`);
  const inner = (e as unknown as { o: { read: (...a: unknown[]) => Promise<void> } }).o, was = inner.read;
  inner.read = (...a) => { runs++; return was(...a); };
  let left = false;
  const a = e.read('a', [1, 2, 3], say('a'), () => left);
  await land(1);
  const b = e.read('a', [1, 2, 3, 4, 5], say('b'));
  left = true;
  await land(3);
  // The question comes, others ask too, and it goes on all the same.
  busy = true;
  const c = e.take('a', [1, 2, 3, 4, 5, 6, 7], { say: say('c'), gone: () => false });
  await land(3);
  assert.deepEqual((await c)!.tokens, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([await a, await b, runs], [false, false, 1]);
  assert.equal(says.join(' '), 'a0 a1 b1 b2 b3 b4 c4 c5 c6 c7');
  assert.equal(e.tokens, 0);
  // Another text under the same name ends the one before, and so does somebody who leaves after Ask.
  busy = false;
  void e.read('d', [1, 2, 3, 4], () => {});
  await land(1);
  let gone = false;
  const d = e.take('d', [1, 2, 3, 4, 5], { say: () => {}, gone: () => gone });
  gone = true;
  await land(1);
  assert.deepEqual((await d)!.tokens, [1, 2]);
  void e.read('f', [1, 2, 3, 4], () => {});
  await land(1);
  const f = e.take('f', [1, 9, 3, 4, 5], { say: () => assert.fail('nothing goes on'), gone: () => false });
  await land(1);
  assert.deepEqual((await f)!.tokens, [1, 2]);
});

test('read in pieces that are put at the end one after the other, a page says the same', async () => {
  ch.floor.contexts.leave(0);
  const plain = one(await send('chat', chat(PAGE + Q)), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  const parts = [90, 170, 240, PAGE.length].map((n) => PAGE.slice(0, PAGE.lastIndexOf('\n', n) + 1));
  let next = 1; const all: Promise<Heard>[] = [];
  const go = (text: string): void => void all.push(send('early', early('ffffffff', text), (name, d) => { if (name === 'read' && (d.got as number) < (d.of as number) && next < parts.length) go(parts[next++]); }));
  go(parts[0]);
  while (all.length < parts.length) await new Promise((r) => setTimeout(r, 5));
  const got = await send('chat', chat(PAGE + Q, { early: 'ffffffff' }));
  await Promise.all(all);
  assert.equal(one(got, 'done').fingerprint, plain);
});

test('asked to start fresh, it reads all of it again, says the same, and leaves the talks it keeps alone', async () => {
  ch.floor.contexts.leave(0);
  const first = await send('chat', chat(PAGE + Q)), again = await send('chat', chat(PAGE + Q)), kept = () => (ch.floor.contexts as unknown as { items: { s: Session }[] }).items.map((x) => x.s.tokens.length).join(), had = kept();
  assert.ok(had);
  assert.ok((one(again, 'start').reused as number) > 200, 'as it is, the second time is from memory');
  const fresh = await send('chat', chat(PAGE + Q, { fresh: true }));
  assert.equal(one(fresh, 'start').reused, one(first, 'start').reused, 'only what goes in front of every talk is already read');
  assert.equal(one(fresh, 'done').fingerprint, one(first, 'done').fingerprint);
  assert.equal(kept(), had);
});
