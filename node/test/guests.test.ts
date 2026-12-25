import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../src/real/arena.ts';
import { Guests, PART, printOf, vectorOf, type GuestsOptions } from '../src/real/guests.ts';
import { pack } from '../src/real/mural.ts';
import { historyOf, readHistory } from '../src/real/history.ts';
import { LocalExperts, seatCount } from '../src/real/moe.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { C, Random, randomChamber } from './random-moe.ts';

const TEXT = 'Marley was dead: to begin with. There is no doubt whatever about that.\n\nOld Marley was as dead as a door-nail. '.repeat(3);
type Call = [number, number, string];
type Ev = { name: string; data: any };

/** Sits down at a floor and hands over what it says until `enough`. */
async function sit(url: string, seat: number | undefined, enough: (all: Ev[]) => boolean): Promise<{ all: Ev[]; leave: () => void }> {
  const ac = new AbortController(), res = await fetch(`${url}/v1/sit`, { method: 'POST', body: JSON.stringify({ seat }), signal: ac.signal }), all: Ev[] = [];
  assert.equal(res.status, 200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  while (!enough(all)) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    for (let cut = buf.indexOf('\n\n'); cut >= 0; cut = buf.indexOf('\n\n')) { const [, name, data] = /^event: (\w+)\ndata: (.*)$/s.exec(buf.slice(0, cut))!; all.push({ name, data: JSON.parse(data) }); buf = buf.slice(cut + 2); }
  }
  return { all, leave: () => ac.abort() };
}
const reads = (all: Ev[]) => all.filter((e) => e.name === 'read').map((e) => e.data as { from: number; words: string[]; calls: Call[]; now: number });
const tell = (url: string, body: unknown) => fetch(`${url}/v1/sat`, { method: 'POST', body: JSON.stringify(body) });

test('a guest is read the book, gets the calls of one seat and comes back with the same bytes', async () => {
  const { floor, url, close } = await randomChamber({ book: { title: 'A book', text: TEXT, guestMs: 5 } });
  try {
    let looked = 0;
    floor.chamber!.onAnswers = () => { looked++; };
    const { all, leave } = await sit(url, 21, (a) => reads(a).length >= 12), hi = all[0], some = reads(all);
    assert.equal(hi.name, 'seat');
    assert.deepEqual([hi.data.seat, hi.data.title, hi.data.now, hi.data.from, hi.data.words], [21, 'A book', 0, 0, []]);
    assert.equal(some.map((r) => r.words.join('')).join(''), TEXT.slice(0, some.map((r) => r.words.join('')).join('').length));
    assert.deepEqual(some.map((r) => r.from), some.map((_, i) => i * PART));
    const calls = some.flatMap((r) => r.calls.map((c) => ({ c, words: r.words.length })));
    assert.ok(calls.length > 4, `${calls.length} calls`);
    assert.ok(calls.every(({ c, words }) => c[1] >= 0 && c[1] < words));

    // The seat's own weights and nothing else.
    const own = new LocalExperts(new Arena(), C);
    await own.load(new Random(), [21]);
    const got = calls.map(({ c: [k, , x] }) => {
      const b = Buffer.from(x, 'base64'), q = new Int16Array(C.hidden);
      for (let i = 0; i < C.hidden; i++) q[i] = b.readInt16LE(8 + i * 2);
      const [out] = own.answer({ q, scale: Float64Array.of(b.readDoubleLE(0)), t: 1, n: C.hidden }, [{ seat: 21, tok: 0 }]);
      return [k, printOf(new Uint8Array(out.buffer, out.byteOffset, out.byteLength))] as [number, string];
    });
    const id = hi.data.id as string, ok = await (await tell(url, { id, got: got.slice(1) })).json();
    assert.deepEqual([ok.answered, ok.same, ok.words.length > 0], [got.length - 1, got.length - 1, true]);
    // Said twice it counts once, and a wrong one is counted as wrong.
    assert.deepEqual(await (await tell(url, { id, got: [...got.slice(1), [got[0][0], 'ffffffffffffffff'], [999_999, 'x']] })).json(), { answered: got.length, same: got.length - 1 });
    const { book, ...rest } = floor.status().guests!;
    assert.deepEqual(rest, { title: 'A book', now: 1, computers: 0, seats: 1, sat: 1, answered: got.length, same: got.length - 1, most: { people: 1, seats: 1 } });
    // The book as the page gets it: the seat plus one for each word, two bytes each.
    const wall = Buffer.from(await (await fetch(`${url}/v1/book`)).arrayBuffer());
    assert.equal(wall.length, book.words * 2);
    assert.ok(book.done > 0);
    assert.deepEqual([...wall].filter((_, i) => i % 2 === 0).filter(Boolean), new Array(book.done).fill(22));
    assert.equal(looked, 0, 'no holder is asked, or paid, for what guests are read');
    leave();
    for (let i = 0; i < 100 && floor.guests!.around; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(floor.guests!.around, 0);
    assert.equal((await tell(url, { id, got: [] })).status, 404);
    for (const [body, status] of [[{ seat: seatCount(C) }, 400], [{ seat: -1 }, 400], [{ seat: 1.5 }, 400], [{ seat: 'x' }, 400]] as const) assert.equal((await fetch(`${url}/v1/sit`, { method: 'POST', body: JSON.stringify(body) })).status, status);

    const h = historyOf(floor.status(), null), file = join(mkdtempSync(join(tmpdir(), 'quorum-guests-')), 'h.json');
    writeFileSync(file, JSON.stringify(h));
    assert.deepEqual(readHistory(file, C)?.guests, { sat: 1, answered: got.length, same: got.length - 1, most: { people: 1, seats: 1 } });
    writeFileSync(file, JSON.stringify({ ...h, guests: { sat: 1, answered: 2, same: 3 } }));
    assert.equal(readHistory(file, C), null);
    // Counts kept before the most at one time was.
    writeFileSync(file, JSON.stringify({ ...h, guests: { sat: 4, answered: 9, same: 9 } }));
    const old = new Guests({ title: 'B', tokens: [], say: () => () => '', read: async () => {}, busy: () => false, seats: 1 }, readHistory(file, C)!.guests);
    assert.deepEqual([old.sat, old.view().most], [4, { people: 0, seats: 0 }]);
  } finally { await close(); }
});

test('a floor without a book has no chairs for guests', async () => {
  const { url, close } = await randomChamber();
  try { assert.equal((await fetch(`${url}/v1/sit`, { method: 'POST', body: '{}' })).status, 503); } finally { await close(); }
});

const room = (more: Partial<GuestsOptions> = {}) => {
  const seen: { tokens: number[]; first: boolean }[] = [], g = new Guests({ title: 'B', tokens: Array.from({ length: 40 }, (_, i) => i), say: () => (t) => ` ${t}`, busy: () => false, seats: 100, everyMs: 1e9, random: () => 0,
    read: async (tokens, first, note) => { seen.push({ tokens, first }); note({ q: Int16Array.of(1, 2, 3, 4), scale: Float64Array.of(0.5, 0.25), t: 2, n: 2 }, [{ seat: 99, tok: 1 }, { seat: 7, tok: 0 }], [Float32Array.of(1, 2), Float32Array.of(3, 4)]); }, ...more });
  const sit = (seat?: number, look = false) => { const heard: Ev[] = [], leave = g.join({ event: (name, data) => heard.push({ name, data }), end: () => heard.push({ name: 'end', data: null }) }, { ...(seat === undefined ? {} : { seats: [seat] }), look }); return { heard, leave }; };
  return { g, seen, sit };
};
const settle = () => new Promise((r) => setTimeout(r, 5));

test('a seat called for about a third of the text is given before one that is always or hardly called', async () => {
  let at = 0;
  const { g, sit } = room({ read: async (tokens, _first, note) => {
    // Seat 3 is called by every token, seat 5 by three in eight, seat 9 once.
    const jobs = tokens.flatMap((_, tok) => [{ seat: 3, tok }, ...(tok % 3 === 0 ? [{ seat: 5, tok }] : []), ...(at++ === 0 ? [{ seat: 9, tok }] : [])]);
    note({ q: new Int16Array(16), scale: new Float64Array(8), t: 8, n: 2 }, jobs, jobs.map(() => Float32Array.of(0)));
  } });
  await g.warm(40);
  assert.deepEqual([sit(), sit(), sit(), sit()].map((x) => x.heard[0].data.seat), [5, 9, 3, 5]);
  g.close();
});

test('nothing is read to an empty room, and somebody who comes later hears what was just read', async () => {
  const { g, seen, sit } = room();
  assert.equal(await g.turn(), 0);
  const a = sit(99);
  await settle();
  assert.equal(seen.length, 1);
  const b = sit(7);
  assert.deepEqual([b.heard[0].data.from, b.heard[0].data.words.length], [0, PART]);
  await g.turn();
  assert.deepEqual(a.heard.at(-1)!.data.calls.map((c: Call) => [c[1], c[2]]), [[1, vectorOf({ q: Int16Array.of(1, 2, 3, 4), scale: Float64Array.of(0.5, 0.25), t: 2, n: 2 }, 1).toString('base64')]]);
  assert.equal(b.heard.at(-1)!.data.calls.length, 1);
  a.leave(); b.leave();
  assert.equal(await g.turn(), 0);
  g.close();
});

test('the book waits while a person is being answered, and the guests are told once', async () => {
  let busy = false;
  const { g, seen, sit } = room({ busy: () => busy }), a = sit();
  await settle();
  busy = true;
  await g.turn(); await g.turn();
  const late = sit();
  assert.deepEqual([a, late].map((x) => x.heard.filter((e) => e.name === 'wait').length), [1, 1]);
  assert.equal(seen.length, 1);
  busy = false;
  await g.turn();
  assert.equal(seen.length, 2);
  g.close();
  assert.equal(a.heard.at(-1)!.name, 'end');
});

test('guests are spread over the seats the book calls, the book starts over, and one who never answers is let go', async () => {
  const { g, seen, sit } = room({ most: 3, memory: 20 });
  await g.warm(24);
  assert.deepEqual(seen.splice(0).map((s) => [s.tokens[0], s.first]), [[0, true], [8, false], [16, false]]);
  const all = [sit(), sit(), sit()], seats = all.map((x) => x.heard[0].data.seat);
  assert.deepEqual(seats, [7, 99, 7]);
  assert.deepEqual(all.map((x) => x.heard[0].data.often), [0.125, 0.125, 0.125]);
  assert.equal(all[0].heard[0].data.from, 0, 'what was read to nobody is not told');
  assert.deepEqual([g.full(), g.full(true)], [true, false]);
  await settle();
  for (let i = 0; i < 5; i++) await g.turn();
  assert.deepEqual(seen.map((s) => [s.tokens[0], s.first]), [[0, true], [8, false], [16, true], [24, false], [32, true], [0, true]]);
  for (let i = 0; i < 520; i++) await g.turn();
  assert.equal(all[0].heard.at(-1)!.name, 'end');
  assert.equal(g.around, 0);
  g.close();
});

test('everybody hears which seats have somebody on them, once somebody there has answered', async () => {
  const { g, sit } = room(), a = sit(99), rooms = (x: { heard: Ev[] }) => x.heard.filter((e) => e.name === 'room').map((e) => [e.data.now, e.data.seats]), id = (x: { heard: Ev[] }) => x.heard[0].data.id as string;
  const answer = (x: { heard: Ev[] }) => g.take(id(x), x.heard.filter((e) => e.name === 'read').flatMap((e) => (e.data.calls as Call[]).map(([k]): [number, string] => [k, 'x'])));
  await settle();
  assert.deepEqual(rooms(a), [[0, []]], 'looking on is not sitting');
  answer(a);
  await g.turn(); await g.turn();
  assert.deepEqual(rooms(a), [[0, []], [1, [99]]], 'told once');
  const b = sit(7);
  await g.turn();
  assert.deepEqual(rooms(b), [[1, [99]]], 'whoever comes later is told who is here');
  answer(b);
  await g.turn();
  assert.deepEqual(rooms(b).at(-1), [2, [7, 99]]);
  a.leave();
  await g.turn();
  assert.deepEqual(rooms(b).at(-1), [1, [7]]);
  assert.deepEqual(g.view().most, { people: 2, seats: 2 }, 'the most at one time stays');
  g.close();
});

test('everybody is told which words went to the seats of others who answer, and nothing of what those were sent', async () => {
  // Every token calls seats 5 and 7, every other one 9 too.
  const { g, sit } = room({ tokens: Array.from({ length: 64 }, (_, i) => i), read: async (tokens, _first, note) => {
    const jobs = tokens.flatMap((t, tok) => [5, 7, ...(t % 2 ? [9] : [])].map((seat) => ({ seat, tok })));
    note({ q: new Int16Array(16), scale: new Float64Array(8), t: 8, n: 2 }, jobs, jobs.map(() => Float32Array.of(0)));
  } });
  const a = sit(5), b = sit(9), c = sit(9, true), last = (x: { heard: Ev[] }) => x.heard.filter((e) => e.name === 'read').at(-1)!.data as { calls: Call[]; room?: [number, number][] };
  const answer = (x: { heard: Ev[] }) => g.take(x.heard[0].data.id, last(x).calls.map(([k]): [number, string] => [k, 'x']));
  await g.turn();
  assert.equal(last(a).room, undefined, 'nobody has answered yet');
  answer(b);
  await g.turn();
  assert.deepEqual(last(a).room, [1, 3, 5, 7].map((tok) => [tok, 9]));
  assert.equal(last(b).room, undefined, 'their own are in their calls');
  answer(a);
  await g.turn();
  assert.deepEqual(last(b).room, Array.from({ length: 8 }, (_, tok) => [tok, 5]));
  assert.deepEqual(last(c).room, last(b).room, 'somebody who listens is told too');
  b.leave();
  await g.turn();
  assert.equal(last(a).room, undefined);
  g.close();
});

test('whoever sent a link hears that their friend sat down, and hears it again after a broken connection', async () => {
  const { g } = room(), heard = (wish: object) => { const all: Ev[] = []; return { all, leave: g.join({ event: (name: string, data: unknown) => void all.push({ name, data }), end() {} } as never, wish) }; };
  const friends = (x: { all: Ev[] }) => x.all.filter((e) => e.name === 'friend').map((e) => e.data.seat), answer = (x: { all: Ev[] }) => { const read = x.all.filter((e) => e.name === 'read').flatMap((e) => e.data.calls as Call[]); g.take(x.all[0].data.id, [[read[0][0], 'x']]); };
  const a = heard({ seats: [99] }), other = heard({ seats: [7] });
  await g.turn();
  answer(a); answer(other);
  const b = heard({ seats: [7], by: 99 });
  await g.turn();
  assert.deepEqual(friends(a), [], 'opening the link is not sitting down');
  answer(b);
  assert.deepEqual([friends(a), friends(other), friends(b)], [[7], [], []]);
  a.leave();
  const back = heard({ seats: [99] });
  await g.turn();
  assert.deepEqual(friends(back), []);
  answer(back);
  assert.deepEqual(friends(back), [7]);
  g.close();
});

test('a word gets the color of the seat that first worked on it, only for a right answer, and never for one of our checks', async () => {
  // Every token calls seats 5 and 9.
  const { g } = room({ tokens: Array.from({ length: 40 }, (_, i) => i), say: () => (t) => ` w${t}`, memory: 16, read: async (tokens, _first, note) => {
    const jobs = tokens.flatMap((_, tok) => [5, 9].map((seat) => ({ seat, tok })));
    note({ q: new Int16Array(16), scale: new Float64Array(8), t: 8, n: 2 }, jobs, jobs.map(() => Float32Array.of(0)));
  } });
  const right = printOf(new Uint8Array(4)), sit = (wish: object) => { const all: Ev[] = []; return { all, leave: g.join({ event: (name: string, data: unknown) => void all.push({ name, data }), end() {} } as never, wish) }; };
  const reads = (x: { all: Ev[] }) => x.all.filter((e) => e.name === 'read').map((e) => e.data as { calls: Call[]; on: number[] }), answer = (x: { all: Ev[] }, print: (i: number) => string) => g.take(x.all[0].data.id, reads(x).at(-1)!.calls.map(([k], i) => [k, print(i)]));
  const ours = sit({ seats: [9], test: true }), a = sit({ seats: [5] });
  await g.turn();
  assert.deepEqual(reads(a)[0].on, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(answer(ours, () => right), { answered: 8, same: 8 });
  assert.deepEqual([g.view().sat, g.view().answered, g.view().most, g.view().book], [0, 0, { people: 0, seats: 0 }, { words: 40, done: 0, at: 8 }]);
  assert.deepEqual(answer(a, (i) => (i < 6 ? right : 'ffffffffffffffff')), { answered: 8, same: 6, words: [0, 1, 2, 3, 4, 5] });
  assert.deepEqual([...g.mural.by.slice(0, 9)], [6, 6, 6, 6, 6, 6, 0, 0, 0]);
  await g.turn();
  answer(a, () => right);
  a.leave();
  const b = sit({ seats: [9] });
  // 16 tokens are read, 2 words of them bare: the next stretch is barer than that but the book goes on from where it is.
  for (let i = 0; i < 3; i++) { await g.turn(); answer(b, () => right); }
  assert.equal(g.mural.done, 38);
  assert.deepEqual([g.mural.by[0], g.mural.by[20]], [6, 10]);
  await g.turn();
  assert.deepEqual(reads(b).at(-1)!.on, [0, 1, 2, 3, 4, 5, 6, 7], 'back to the stretch with two bare words');
  answer(b, () => right);
  assert.equal(g.mural.done, 40);
  assert.equal(g.mural.by[0], 6, 'a word keeps its first color');
  g.close();
});

test('after a restart the book goes on where it was, with its colors', async () => {
  const tokens = Array.from({ length: 40 }, (_, i) => i), o = { tokens, say: () => (t: number) => ` w${t}` }, by = new Uint8Array(80);
  by[0] = 6;
  const g = new Guests({ ...room(o).g.o }, { sat: 3, answered: 9, same: 9, book: { words: 40, by: pack(by), at: 24 } }), all: Ev[] = [];
  g.join({ event: (name: string, data: unknown) => void all.push({ name, data }), end() {} } as never, { seats: [99] });
  await g.turn();
  assert.deepEqual(all.find((e) => e.name === 'read')!.data.on, [24, 25, 26, 27, 28, 29, 30, 31]);
  assert.deepEqual([g.view().book, g.mural.by[0]], [{ words: 40, done: 1, at: 32 }, 6]);
  g.close();
});

test('once somebody is on every lively seat the next guests get seats of their own, unless the book hardly calls them', async () => {
  // Seat s is called by the first 64 - s of 64 tokens, so the higher the seat the quieter.
  const { g, sit } = room({ tokens: Array.from({ length: 64 }, (_, i) => i), read: async (tokens, _first, note) => {
    const jobs = tokens.flatMap((t, tok) => Array.from({ length: 64 - t }, (_, seat) => ({ seat, tok })));
    note({ q: new Int16Array(16), scale: new Float64Array(8), t: 8, n: 2 }, jobs, jobs.map(() => Float32Array.of(0)));
  } });
  await g.warm(64);
  const got = Array.from({ length: 70 }, () => sit().heard[0].data.seat as number), often = (s: number) => (64 - s) / 64;
  assert.ok(got.slice(0, 24).every((s) => Math.abs(often(s) - 0.35) < 0.25), 'the lively ones go first');
  assert.equal(new Set(got.slice(0, 63)).size, 63, 'nobody shares while there is another');
  assert.ok(!got.includes(63), 'the seat called once in 64 tokens is nobody’s');
  g.close();
});

test('somebody who only listens hears the words that call a seat, takes nobody’s chair and can’t answer', async () => {
  const { g, sit } = room({ most: 2 }), a = sit(99, true), b = sit(99);
  await settle();
  const calls = (x: { heard: Ev[] }) => x.heard.filter((e) => e.name === 'read').flatMap((e) => e.data.calls as Call[]);
  assert.deepEqual(calls(a).map((c) => c.slice(0, 3)), [[0, 1, '']]);
  assert.equal(calls(b).length, 1);
  assert.ok(calls(b)[0][2].length > 8);
  assert.deepEqual(g.take(a.heard[0].data.id, [[0, 'x'], [1, 'x']]), { answered: 0, same: 0 });
  assert.deepEqual([sit(7, true), sit(7, true), sit(7, true)].map((x) => x.heard[0].data.seat), [7, 7, 7]);
  assert.deepEqual([g.full(), g.full(true)], [false, true]);
  sit(7);
  assert.equal(g.full(), true);
  assert.equal(g.now, 0);
  g.close();
});

test('listeners don’t push a guest off the lively seats', async () => {
  const { g, sit } = room();
  await g.warm(24);
  const heard = sit(undefined, true).heard[0].data.seat;
  assert.equal(sit().heard[0].data.seat, heard);
  g.close();
});
