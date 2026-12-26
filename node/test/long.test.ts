// Five pages at once and answers of a page: the same bits as in one piece, and nobody with a short question waits for them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { generate, LocalExperts, prefill, seatCount, Session, type Forward } from '../src/real/moe.ts';
import { C, Random, randomChamber } from './random-moe.ts';

let ch: Awaited<ReturnType<typeof randomChamber>>, own: LocalExperts;
before(async () => { ch = await randomChamber(); own = new LocalExperts(ch.floor.a, C); await own.load(new Random(), [...Array(seatCount(C)).keys()]); });
after(() => ch.close());

type Heard = [string, Record<string, unknown>][];
async function send(path: string, body: unknown, on?: (name: string, d: Record<string, unknown>) => void): Promise<Heard> {
  const res = await fetch(`${ch.url}/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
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
const says = (h: Heard) => of(h, 'token').map((t) => t.text).join('');
// The tokenizer of these tests makes a token of every letter.
const pages = (letters: number, who = 'a') => Array.from({ length: Math.ceil(letters / 16) }, (_, i) => `line ${i} of ${who} it`).join('\n').slice(0, letters);
const chat = (content: string, more: object = {}) => ({ messages: [{ role: 'user', content }], maxTokens: 30, temperature: 0.7, seed: 'long', ...more });

test('five pages are read in one go, with the bits they have in one piece, and the talk about them goes on', async () => {
  const messages = [{ role: 'user' as const, content: pages(3000) }], ids = ch.floor.promptFor({ messages, proof: null });
  assert.ok(ids.length > 3000 && ids.length <= 3400, String(ids.length));
  const got = await send('chat', { ...chat(''), messages, maxTokens: 300 }), done = one(got, 'done');
  const alone = await generate(ch.floor.a, ch.floor.floor!, ids, own.call, { maxNew: 300, temperature: 0.7, topP: 0.9, seed: 'long' }, undefined, new Session(C, undefined, 4096));
  assert.equal(done.fingerprint, alone.fingerprint);
  const next = [...messages, { role: 'assistant' as const, content: says(got) }, { role: 'user' as const, content: 'And then?' }], more = await send('chat', { ...chat(''), messages: next });
  if (ch.floor.promptFor({ messages: next, proof: null }).length > ids.length) assert.ok((one(more, 'start').reused as number) > 3000, `${one(more, 'start').reused} of it was still known`);
  ch.floor.contexts.leave(0);
  assert.equal(one(await send('chat', { ...chat(''), messages: next }), 'done').fingerprint, one(more, 'done').fingerprint);
});

test('read before Ask, and grown in the box from a page to five, it is the same answer', async () => {
  const text = pages(2900, 'b'), plain = one(await send('chat', chat(`${text}\n\nWho is it?`)), 'done').fingerprint;
  ch.floor.contexts.leave(0);
  for (const n of [400, 1500, 2900]) assert.deepEqual(one(await send('early', { id: 'longlong', messages: [{ role: 'user', content: text.slice(0, n) }] }), 'done'), { all: true });
  const quick = await send('chat', chat(`${text}\n\nWho is it?`, { early: 'longlong' }));
  assert.ok((one(quick, 'start').early as number) > 2900);
  assert.equal(one(quick, 'done').fingerprint, plain);
});

test('a talk that begins with an app\'s own words has the same room', async () => {
  const messages = [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: pages(3100, 'c') }], got = await send('chat', { ...chat(''), messages });
  assert.equal(one(got, 'error'), undefined);
  assert.ok((one(got, 'start').promptTokens as number) > 3000);
  const res = await fetch(`${ch.url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'random', messages, max_tokens: 400 }) });
  assert.ok(((await res.json()) as { usage: { prompt_tokens: number } }).usage.prompt_tokens > 3000);
});

test('one long text is read at a time, and a short question goes by the ones that wait', async () => {
  const order: string[] = [], heard = (who: string) => (name: string) => { if (name === 'start') order.push(who); };
  let rest: Promise<Heard[]> | null = null;
  const first = send('chat', chat(pages(2900, 'd')), (name, d) => {
    heard('first')(name);
    if (name === 'prefill') rest ??= (async () => {
      const second = send('chat', chat(pages(2900, 'e')), heard('second'));
      while (!ch.floor.queue.length) await new Promise((r) => setTimeout(r, 1));
      return Promise.all([second, send('chat', chat('Hello there.'), heard('short'))]);
    })();
    if (name === 'token' && d.i === 1) order.push('first reads no more');
  });
  await first;
  const all = await rest!;
  assert.ok(all.every((h) => one(h, 'done')));
  assert.deepEqual(order, ['first', 'short', 'first reads no more', 'second']);
});

test('with many asking, answers are kept short, but not those of whoever holds seats', async () => {
  const others = Array.from({ length: 12 }, () => ({ fills: 0 })) as unknown as typeof ch.floor.active;
  ch.floor.active.push(...others);
  try {
    assert.equal(one(await send('chat', chat('Hello.', { maxTokens: 400 })), 'start').maxNew, 160);
  } finally {
    ch.floor.active = ch.floor.active.filter((j) => !others.includes(j));
  }
  assert.equal(one(await send('chat', chat('Hello.', { maxTokens: 400 })), 'start').maxNew, 400);
  assert.equal(one(await send('chat', chat('Hello.', { maxTokens: 4000 })), 'start').maxNew, 600);
});

test('a text is read in small steps while somebody is being answered, in big ones otherwise, and the bits are the same', async () => {
  const text = pages(1500, 'j'), sizes = (h: Heard) => of(h, 'prefill').map((d) => d.tokens as number), alone = await send('chat', chat(text));
  ch.floor.contexts.leave(0);
  assert.equal(Math.max(...sizes(alone)), 64);
  const other = { fills: 0, reading: false } as unknown as typeof ch.floor.active[number];
  ch.floor.active.push(other);
  let beside: Heard, short: Heard;
  try {
    [beside, short] = [await send('chat', chat(text)), await send('chat', chat('Is a short question kept waiting by any of this?'))];
  } finally {
    ch.floor.active = ch.floor.active.filter((j) => j !== other);
  }
  assert.equal(Math.max(...sizes(beside)), 8);
  assert.equal(one(beside, 'done').fingerprint, one(alone, 'done').fingerprint);
  assert.ok(sizes(short).length <= 2, 'a short one is read at once');
  // Halfway through, the other one is done.
  ch.floor.contexts.leave(0);
  ch.floor.active.push(other);
  const both = await send('chat', chat(text), (name) => { if (name === 'prefill') ch.floor.active = ch.floor.active.filter((j) => j !== other); });
  assert.deepEqual([Math.min(...sizes(both).slice(0, 2)), Math.max(...sizes(both))], [8, 64]);
  assert.equal(one(both, 'done').fingerprint, one(alone, 'done').fingerprint);
});

test('only a talk that asks about this project is told about it', () => {
  const read = (messages: { role: string; content: string }[]) => Buffer.from(ch.floor.promptFor({ messages, proof: null } as Parameters<typeof ch.floor.promptFor>[0])).toString('latin1');
  const text = { role: 'user', content: pages(1300, 'k') }, said = { role: 'assistant', content: 'yes' }, q = { role: 'user', content: 'who?' };
  assert.ok(!read([q]).includes('Quorum') && read([q]).includes('You are a helpful assistant.'));
  assert.ok(read([{ role: 'user', content: 'who are you?' }, said, q]).includes('Quorum'));
  for (const none of ['', ' ']) assert.ok(!read([{ role: 'system', content: none }, q]).includes('<|system|>'), 'an empty system prompt is none');
  for (const talk of [[text], [text, said, q], [q, said, text], [text, said, q, said, q]]) assert.ok(!read(talk).includes('Quorum') && read(talk).includes('Answer from the text'));
  assert.ok(!read([{ role: 'system', content: 'Be brief.' }, text]).includes('Answer from the text'), 'an app says its own');
  // What the live page brings from a web page grows while its question is typed, and starts the same way at every length.
  const brought = (letters: number) => read([{ role: 'user', content: `From a web page:\n\n${'a ship left the harbour. '.repeat(100).slice(0, letters)}` }]);
  assert.ok(brought(40).includes('Answer from the text')); assert.ok(brought(2400).startsWith(brought(40).slice(0, brought(40).indexOf('harbour'))));
});

test('a chat moved to a bigger room goes on with the same bits, and a full one says so', async () => {
  const { a, floor: f } = ch.floor, read = (s: Session, t: number[]) => prefill(a, f!, s, t, own.call, 16) as Promise<Forward>;
  const ids = Array.from({ length: 90 }, (_, i) => (i * 37) % 250), whole = new Session(C, undefined, 200), s = new Session(C, undefined, 64);
  const want = (await read(whole, ids)).logits;
  await read(s, ids.slice(0, 60));
  await assert.rejects(read(s.copy(), ids.slice(60)), /context is full \(64 tokens\)/);
  const big = s.copy(s.pos, 128);
  assert.deepEqual((await read(big, ids.slice(60))).logits, want);
  assert.throws(() => s.copy(60, 32), /there is room for 32 words/);
});

test('an answer that ended by itself is the same whatever length was allowed, so a link may ask for it with less', async () => {
  const room = await randomChamber({ c: { ...C, eos: [257, ...Array.from({ length: 12 }, (_, i) => 5 + 20 * i)] } }), was = ch;
  ch = room;
  try {
    let ended = 0;
    for (let i = 0; i < 8; i++) {
      const [much, less] = [one(await send('chat', chat('Hello.', { maxTokens: 400, seed: `end-${i}` })), 'done'), one(await send('chat', chat('Hello.', { maxTokens: 160, seed: `end-${i}` })), 'done')];
      if ((much.tokens as number) > 160) continue;
      ended++;
      assert.equal(much.stopped, true);
      assert.deepEqual([less.fingerprint, less.tokens], [much.fingerprint, much.tokens]);
    }
    assert.ok(ended > 4, `${ended} of 8 ended by themselves`);
  } finally {
    ch = was;
    await room.close();
  }
});

test('what is asked after a text is still about the text, however long the talk gets', async () => {
  const text = pages(2700, 'f'), read = (messages: { role: string; content: string }[], more: object = {}) => Buffer.from(ch.floor.promptFor({ messages, proof: null, maxNew: 160, ...more } as Parameters<typeof ch.floor.promptFor>[0])).toString('latin1');
  const talk = [{ role: 'user', content: text }];
  for (let n = 1; n <= 9; n++) {
    talk.push({ role: 'assistant', content: `answer ${n} ${'v'.repeat(150)}` }, { role: 'user', content: `question ${n} ${'w'.repeat(60)}` });
    const p = read(talk);
    assert.ok(p.length <= 4096 - 160);
    assert.ok(p.includes(text) && p.includes('answer 1 ') && p.endsWith(`question ${n} ${'w'.repeat(60)}\n<|assistant|>\n`), `question ${n}`);
  }
  assert.ok(!read(talk).includes('question 1 ') && read(talk).includes('answer 9 '), 'the turns between are what goes');
  // Its answer left no room for another question: the text and the question go together.
  const full = read([{ role: 'user', content: text }, { role: 'assistant', content: 'x'.repeat(1300) }, { role: 'user', content: 'and why?' }]);
  assert.ok(full.includes(`${text}\n\nand why?`) && !full.includes('xxx'));
  // A second text takes the place of the first, and one longer than the window is refused by itself.
  const other = pages(2600, 'g'), two = read([...talk, { role: 'assistant', content: 'yes' }, { role: 'user', content: other }]);
  assert.ok(two.includes(other) && !two.includes(text));
  assert.throws(() => read([...talk, { role: 'assistant', content: 'yes' }, { role: 'user', content: pages(3300, 'h') }]), /keep it under 3400/);
  // In a smaller window too: a page and a question about it.
  const page = pages(1300, 'i'), small = read([{ role: 'user', content: page }, { role: 'assistant', content: 'y'.repeat(120) }, { role: 'user', content: 'who?' }], { window: 1750 });
  assert.ok(small.includes(page) && small.includes('who?'));
});
