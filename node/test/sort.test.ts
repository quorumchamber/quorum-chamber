import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asking, decide, KIND, kindsOf, sortingOf, spelledOut } from '../src/real/sort.ts';
import { chatIds, forward, loadFloor, LocalExperts, seatCount, Session } from '../src/real/moe.ts';
import { Arena } from '../src/real/arena.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const wants = (o: Record<number, number>, size = 12) => Float64Array.from({ length: size }, (_, i) => o[i] ?? 0), never = async () => { throw new Error('nothing more to read'); };

test('names part ways where their tokens do, and what all of them start with is read with the line', () => {
  const { lead, ways } = kindsOf([[1, 2, 3], [1, 4, 5, 6], [1, 4, 5, 7], [1, 8, 3]]);
  assert.deepEqual(lead, [1]);
  assert.deepEqual(ways.ids, [2, 4, 8]);
  assert.deepEqual([ways.to[0], ways.to[2]], [0, 3]);
  assert.deepEqual((ways.to[1] as typeof ways).ids, [5]);
  assert.throws(() => kindsOf([[1, 2], [1, 2, 3]]), /start of another/);
});

test('one look settles names that start differently, and only shared tokens are read on', async () => {
  const { ways } = kindsOf([[1, 2, 3], [1, 4, 5], [1, 4, 6]]), read: number[] = [];
  const one = await decide(ways, wants({ 2: 5, 4: 1, 9: 50 }), never);
  assert.equal(one.kind, 0);
  assert.ok(one.sure > 0.95 && one.sure < 1, 'other words don’t count');
  const two = await decide(ways, wants({ 4: 1 }), async (t) => { read.push(t); return wants({ 6: 1 }); });
  assert.deepEqual([two.kind, read], [2, [4]]);
  assert.ok(Math.abs(two.sure - (Math.E / (Math.E + 1)) ** 2) < 1e-12, 'every fork on the way counts');
});

test('every kind stands in the examples twice, there and back', () => {
  const { ask, reply } = asking(['good', 'bad']);
  assert.equal(ask, 'Sort each line into one of: good, bad.');
  assert.deepEqual([...reply.matchAll(/Kind: (\w+)\n/g)].map((m) => m[1]), ['good', 'bad', 'bad', 'good']);
  assert.ok(reply.endsWith('\nText: '));
});

test('what is sent is checked before anybody waits', () => {
  assert.deepEqual(sortingOf({ kinds: [' good ', 'bad'], lines: ['a\n b', 3, null] }), { kinds: ['good', 'bad'], lines: ['a b', '3', ''] });
  assert.deepEqual(sortingOf({ kinds: ['a', 'b'], lines: [] }), { kinds: ['a', 'b'], lines: [] });
  for (const [body, why] of [[{}, /must be JSON/], [null, /must be JSON/], [{ kinds: ['a'], lines: ['x'] }, /2 to 8/], [{ kinds: ['a', 'A'], lines: ['x'] }, /same name/], [{ kinds: ['a', ''], lines: ['x'] }, /needs a name/], [{ kinds: ['a', 'b'], lines: Array(101).fill('x') }, /up to 100/], [{ kinds: ['a', 'b'], lines: ['x'.repeat(401)] }, /400 letters/]] as const) assert.match(sortingOf(body as object) as string, why);
});

const LINES = ['late again', 'love it', 'where is my parcel', 'ok', '', 'it broke on day one', 'thanks a lot', 'refund me', 'how much?', 'never again', '“five stars”', 'hm', 'blue or red', 'again: late', '🦊'], KINDS = ['good', 'bad', 'a question'];

test('a dozen lines at a time come out as they would one after the other', async () => {
  const { floor, url, close } = await randomChamber();
  try {
    const send = (body: unknown) => fetch(`${url}/v1/sort`, { method: 'POST', body: JSON.stringify(body) }), heard = async (res: Response) => (await res.text()).split('\n\n').filter(Boolean).map((e) => { const [, name, data] = /^event: (\w+)\ndata: (.*)$/s.exec(e)!; return { name, data: JSON.parse(data) }; });
    // The kinds alone first, the way the page does while somebody still looks for their list.
    const alone = await heard(await send({ kinds: KINDS, lines: [] }));
    assert.deepEqual(alone.map((e) => e.name), ['queue', 'start', 'done']);
    assert.equal(alone.at(-1)!.data.trips, 1);

    const before = floor.status().seatCalls.total, events = await heard(await send({ kinds: KINDS, lines: LINES })), got = events.filter((e) => e.name === 'line').map((e) => e.data as { i: number; kind: number | null; sure?: number }), done = events.at(-1)!;
    assert.equal(done.name, 'done');
    assert.deepEqual(got.map((l) => l.i).sort((a, b) => a - b), LINES.map((_, i) => i));

    const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), experts = new LocalExperts(a, C), t = new Tokenizer(await src.readJson('tokenizer.json')), { ask, reply } = asking(KINDS);
    await experts.load(src, Array.from({ length: seatCount(C) }, (_, i) => i));
    const { lead, ways } = kindsOf(KINDS.map((k) => t.encodeText(spelledOut(k))));
    let deeper = 0;
    for (const { i, kind, sure } of got) {
      if (!LINES[i]) { assert.equal(kind, null); continue; }
      const on: number[] = [], read = async (id?: number) => { if (id !== undefined) { on.push(id); deeper++; } return (await forward(a, f, new Session(C), [...chatIds(t, C, [{ role: 'user', content: ask }]), ...t.encodeText(reply + LINES[i] + KIND), ...lead, ...on], experts.call)).logits; };
      const want = await decide(ways, await read(), read);
      assert.deepEqual([i, kind, sure], [i, want.kind, Math.round(want.sure * 1000) / 1000]);
    }
    assert.equal(done.data.trips, LINES.length - 1 + deeper, 'one trip a line: the kinds were read before');
    assert.equal(floor.status().seatCalls.total - before, done.data.calls);
    assert.equal(done.data.checked, done.data.identical);

    const whole = await (await send({ kinds: KINDS, lines: LINES, stream: false })).json();
    assert.deepEqual(whole.lines, [...got].sort((x, y) => x.i - y.i).map((l) => (l.kind === null ? { kind: null } : { kind: KINDS[l.kind], sure: l.sure })));

    // Through the site, whose host sends blocks of 4 KB, a line goes out when it is decided.
    const site = (await (await fetch(`${url}/site/v1/sort`, { method: 'POST', body: JSON.stringify({ kinds: KINDS, lines: LINES }) })).text()).split(/(?<=\ndata: [^\n]*\n\n)/);
    assert.equal(site.filter((p) => p.includes('event: line')).length, LINES.length);
    for (const p of site) assert.ok(Buffer.byteLength(p) >= 4096 && /^: +\n\nevent: \w+\ndata: /.test(p), p.slice(0, 40));

    const no = await send({ kinds: ['one'], lines: ['x'] });
    assert.equal(no.status, 400);
    assert.match((await no.json()).error, /2 to 8/);
  } finally { await close(); }
});

test('lists wait for each other, and one that nobody waits for any more is dropped', async () => {
  const { floor, url, close } = await randomChamber();
  try {
    const gone = new AbortController(), send = (lines: string[], signal?: AbortSignal) => fetch(`${url}/v1/sort`, { method: 'POST', body: JSON.stringify({ kinds: KINDS, lines, stream: false }), signal });
    const first = send(Array(100).fill('a long wait for a small parcel'), gone.signal).catch(() => null), second = send(['ok', 'late']);
    await new Promise((ok) => setTimeout(ok, 30));
    gone.abort();
    assert.equal(((await (await second).json()) as { lines: unknown[] }).lines.length, 2);
    await first;
    assert.equal(floor.active.length + floor.queue.length, 0);
  } finally { await close(); }
});
