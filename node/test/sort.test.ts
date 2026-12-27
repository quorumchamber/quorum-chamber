import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, kindsOf, leanOf, sortingOf, WORDS } from '../src/real/sort.ts';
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
  assert.ok(one.sure > 0.95, 'other words don’t count');
  const two = await decide(ways, wants({ 4: 5 }), async (t) => { read.push(t); return wants({ 6: 3 }); });
  assert.deepEqual([two.kind, read], [2, [4]]);
});

test('a name the model likes whatever it reads has to be earned', async () => {
  const { ways } = kindsOf([[2], [3], [4, 5], [4, 6]]), asked: number[][] = [];
  const lean = await leanOf(ways, wants({ 2: 4 }), async (t) => { asked.push(t); return wants({ 5: 2 }); });
  assert.deepEqual(asked, [[4]]);
  assert.deepEqual([...lean.keys()], ['', ' 4']);
  assert.equal((await decide(ways, wants({ 2: 4.5, 3: 1 }), never)).kind, 0);
  assert.equal((await decide(ways, wants({ 2: 4.5, 3: 1 }), never, lean)).kind, 1);
});

test('what is sent is checked before anybody waits', () => {
  const ok = sortingOf({ kinds: [' good ', 'bad'], lines: ['a\n b', 3] });
  assert.deepEqual(ok, { kinds: ['good', 'bad'], lines: ['a b', '3'], words: WORDS });
  for (const [body, why] of [[{}, /must be JSON/], [{ kinds: ['a'], lines: ['x'] }, /2 to 8/], [{ kinds: ['a', 'A'], lines: ['x'] }, /same name/], [{ kinds: ['a', ''], lines: ['x'] }, /needs a name/], [{ kinds: ['a', 'b'], lines: [] }, /1 to 100/], [{ kinds: ['a', 'b'], lines: ['x'.repeat(401)] }, /400 letters/]] as const) assert.match(sortingOf(body as object) as string, why);
});

const LINES = ['late again', 'love it', 'where is my parcel', 'ok', 'it broke on day one', 'thanks a lot', 'refund me', 'how much?', 'never again', 'five stars', 'hm', 'blue or red', 'again: late', 'x'], KINDS = ['good', 'bad', 'a question'];

test('a dozen lines at a time come out as they would one after the other', async () => {
  const { floor, url, close } = await randomChamber();
  try {
    const send = (body: unknown) => fetch(`${url}/v1/sort`, { method: 'POST', body: JSON.stringify(body) }), before = floor.status().seatCalls.total;
    const events = (await (await send({ kinds: KINDS, lines: LINES })).text()).split('\n\n').filter(Boolean).map((e) => { const [, name, data] = /^event: (\w+)\ndata: (.*)$/s.exec(e)!; return { name, data: JSON.parse(data) }; });
    const got = events.filter((e) => e.name === 'line').map((e) => e.data as { i: number; kind: number; sure: number }), done = events.at(-1)!;
    assert.deepEqual([events[0].name === 'queue' ? events[1].name : events[0].name, done.name], ['start', 'done']);
    assert.deepEqual(got.map((l) => l.i).sort((a, b) => a - b), LINES.map((_, i) => i));

    const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), experts = new LocalExperts(a, C), t = new Tokenizer(await src.readJson('tokenizer.json'));
    await experts.load(src, Array.from({ length: seatCount(C) }, (_, i) => i));
    const { lead, ways } = kindsOf(KINDS.map((k) => t.encodeText(`"${k}"`)));
    const alone = async (line: string, more: number[] = []) => (await forward(a, f, new Session(C), [...chatIds(t, C, [{ role: 'user', content: WORDS.ask.replace('{kinds}', KINDS.join(', ')).replace('{line}', line) }]), ...lead, ...more], experts.call)).logits;
    const lean = await leanOf(ways, await alone(WORDS.blank), (more) => alone(WORDS.blank, more));
    for (const { i, kind, sure } of got) {
      const on: number[] = [], want = await decide(ways, await alone(LINES[i]), (id) => { on.push(id); return alone(LINES[i], on); }, lean);
      assert.deepEqual([i, kind, sure], [i, want.kind, Math.round(want.sure * 1000) / 1000]);
    }
    assert.equal(floor.status().seatCalls.total - before, done.data.calls);
    assert.equal(done.data.checked, done.data.identical);
    assert.equal(done.data.trips, LINES.length + 2, 'one trip a line, one for what all of them share and one for an empty line');
    assert.equal(floor.contexts.size, 0);

    const no = await send({ kinds: ['one'], lines: ['x'] });
    assert.equal(no.status, 400);
    assert.match((await no.json()).error, /2 to 8/);
  } finally { await close(); }
});
