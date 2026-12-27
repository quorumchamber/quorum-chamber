import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyOf } from '../src/real/history.ts';
import { packMoeSeat } from '../src/real/holder.ts';
import { lead, MOST_PEOPLE, Room, Rooms, SPOKEN, type RoomMsg } from '../src/real/rooms.ts';
import type { Out } from '../src/http.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { MoeSeats, partNames, tensorOf } = await site('moe.ts'), { work } = await site('sit.ts'), W = await site('room.ts');
const S = { name: C.name, hidden: C.hidden, inter: C.inter, layers: C.layers, experts: C.experts }, source = new Random();

type Ev = { name: string; data: any };
const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 500; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`never happened: ${what}`); };
const post = async (url: string, body: object) => { const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };

/** Somebody in a room, over the wire, with a tab that can hold a seat. */
async function person(url: string, me: string, name: string) {
  const ctl = new AbortController(), res = await fetch(`${url}?me=${me}&name=${encodeURIComponent(name)}`, { signal: ctl.signal }), all: Ev[] = [];
  if (!res.ok) return { status: res.status, all, leave: () => ctl.abort(), of: () => [] as any[], error: (await res.json() as any).error };
  void (async () => {
    let buf = '';
    const dec = new TextDecoder();
    for await (const part of res.body!) {
      buf += dec.decode(part as Uint8Array, { stream: true });
      for (let at; (at = buf.indexOf('\n\n')) >= 0; buf = buf.slice(at + 2)) { const b = buf.slice(0, at); if (b.startsWith('event: ')) all.push({ name: b.slice(7, b.indexOf('\n')), data: JSON.parse(b.slice(b.indexOf('data: ') + 6)) }); }
    }
  })().catch(() => {});
  await until(() => all.some((e) => e.name === 'room'), 'the room');
  return { status: res.status, all, leave: () => ctl.abort(), of: (n: string) => all.filter((e) => e.name === n).map((e) => e.data), error: '' };
}

test('two people share a conversation: both see every word, and each word gets the color of whose browser came to the same bytes', async () => {
  const { floor, url, close } = await randomChamber(), at = `${url}/v1/room/lamplight1`;
  try {
    const ana = await person(at, 'anaanaanaana', 'Ana'), ben = await person(at, 'benbenbenben', ' Ben\u0007 ');
    const hello = ben.of('room')[0];
    assert.equal(hello.you, 2);
    assert.deepEqual(hello.people.map((p: any) => [p.id, p.name, p.on]), [[1, 'Ana', false], [2, 'Ben', false]]);
    assert.ok(!JSON.stringify(ana.all).includes('benbenben') && !JSON.stringify(ben.all).includes('anaana'), "nobody is told anybody else's key");

    // A first question while nobody lends a seat: read by both, colored by nobody.
    assert.deepEqual(await post(`${at}/say`, { me: 'anaanaanaana', text: 'aaaa bbbb aaaa bbbb' }), { status: 200, body: { ok: true } });
    await until(() => ben.of('end').length, 'the first answer');
    assert.equal(ben.of('end')[0].state, 'done');
    const words = (p: typeof ana, id: number) => p.of('tok').filter((t) => t.id === id).map((t) => t.text).join('');
    const first = ben.of('ask')[0];
    assert.deepEqual([first.by, first.name, first.text], [1, 'Ana', 'aaaa bbbb aaaa bbbb']);
    assert.equal(words(ana, first.id), words(ben, first.id));
    assert.equal(ana.of('work').length + ben.of('work').length, 0);

    // Now both hold a seat, not the same one, and their browsers do the math.
    const seatOf = async (me: string, id: number) => { const seat = hello.people.find((p: any) => p.id === id).seat, r = await post(`${at}/lend`, { me, seat }); assert.deepEqual(r, { status: 200, body: { seat } }); return seat as number; };
    const seats = [await seatOf('anaanaanaana', 1), await seatOf('benbenbenben', 2)];
    assert.notEqual(seats[0], seats[1]);
    await until(() => ana.of('people').at(-1).every((p: any) => p.on), 'both on');
    const tab = new MoeSeats(S);
    for (const seat of seats) tab.sit(seat, packMoeSeat(await Promise.all((partNames as string[]).map((p) => source.read(tensorOf(S, seat, p)))), C));
    // The random model may stop at once, or walk past their seats: it is asked until both have had a few words of one answer.
    let asked = 1, turn = 0, sent: any[][] = [[], []];
    while (asked < 25 && sent.some((s) => new Set(s.map((w) => w.at)).size < 3)) {
      assert.equal((await post(`${at}/say`, { me: 'benbenbenben', text: 'bbbb aaaa bbbb aaaa' })).status, 200);
      asked++;
      await until(() => ana.of('end').length === asked && ben.of('end').length === asked, 'the next answer');
      turn = ana.of('ask').at(-1).id;
      sent = [ana, ben].map((p) => p.of('work').filter((w) => w.id === turn));
    }
    assert.ok(sent[0].length && sent[1].length, 'both were asked something');
    assert.ok(sent.every((s, i) => s.every((w) => w.calls.every((c: any[]) => c.length === 3 && c[1] === seats[i]))), 'only their own seat, and never the right answer');
    const got = async (w: typeof sent[number]) => (await Promise.all(w.flatMap((x) => x.calls.map(async ([k, seat, v]: [number, number, string]) => [x.id, x.at, k, (await work(tab, seat, [k, 0, v]))[1]]))));
    const mine = await got(sent[0]), theirs = await got(sent[1]);
    // A wrong answer colors nothing, and the same call can't be answered twice.
    const spoiled = mine[0].slice(); spoiled[3] = '0000000000000000';
    assert.deepEqual((await post(`${at}/did`, { me: 'anaanaanaana', got: [spoiled] })).body, { same: 0 });
    assert.deepEqual((await post(`${at}/did`, { me: 'anaanaanaana', got: mine })).body, { same: mine.length - 1 });
    assert.deepEqual((await post(`${at}/did`, { me: 'anaanaanaana', got: mine })).body, { same: 0 });
    // Somebody else's right answers are worth nothing to you.
    assert.deepEqual((await post(`${at}/did`, { me: 'anaanaanaana', got: theirs })).body, { same: 0 });
    assert.deepEqual((await post(`${at}/did`, { me: 'benbenbenben', got: theirs })).body, { same: theirs.length });
    await until(() => ben.of('did').length === 2, 'the colors');

    // Whoever comes later finds it all as it was.
    const cy = await person(at, 'cycycycycycy', ''), found = cy.of('room')[0], last = found.turns.find((t: any) => t.id === turn);
    assert.equal(found.people[2].name, 'Guest 3');
    assert.ok(!seats.includes(found.people[2].seat));
    assert.equal(last.said.join(''), words(ana, turn));
    const called = new Set([...sent[0], ...sent[1]].map((w) => w.at));
    assert.ok(last.color.every((c: number | null, i: number) => (c === null ? !called.has(i) || i === spoiled[1] : called.has(i))), 'a token has a color when one of them worked on it');
    const by = (id: number) => last.color.filter((c: number | null) => c === id).length;
    assert.ok(by(1) > 0 && by(2) > 0, `${by(1)} and ${by(2)} words`);
    const count = found.people.map((p: any) => [p.words, p.calls, p.same]);
    assert.deepEqual(count[1].slice(1), [theirs.length, theirs.length]);
    assert.deepEqual(count[0].slice(1), [mine.length, mine.length - 1]);

    // The model is reminded of what was said before.
    assert.ok(ana.of('end').at(-1).tokens > 0);
    assert.deepEqual(floor.status().shared, { open: 1, people: 3, asked, most: 2 });
    assert.deepEqual(historyOf(JSON.parse(JSON.stringify(floor.status())), null).shared, { asked, most: 2 });

    assert.equal((await post(`${at}/say`, { me: 'nobodynobody', text: 'hi' })).status, 404);
    assert.equal((await post(`${at}/say`, { me: 'anaanaanaana', text: ' \n ' })).status, 400);
    assert.equal((await post(`${url}/v1/room/nosuchroom1/say`, { me: 'anaanaanaana', text: 'hi' })).status, 404);
    assert.equal((await fetch(`${url}/v1/room/lamplight1?me=short`)).status, 400);
    assert.equal((await fetch(`${url}/v1/room/NO?me=anaanaanaana`)).status, 404);
    for (const p of [ana, ben, cy]) p.leave();
  } finally {
    await close();
  }
});

// The rules of a room without a model behind it.
type Asked = { messages: RoomMsg[]; own: number[]; out: Out; gone: boolean };
function madeUp() {
  let now = 1_000_000;
  const asked: Asked[] = [], rooms = new Rooms({ seats: 64, lively: () => [9, 4, 7], clock: () => now, ask: (q) => { const a = { ...q, gone: false }; asked.push(a); return () => { a.gone = true; }; } });
  const come = (r: Room, me: string, name = '', test = false) => { const got: Ev[] = [], leave = r.enter(me, name, test, { event: (n, data) => void got.push({ name: n, data: structuredClone(data) }), end: () => {} }); return { got, leave: leave!, in: !!leave, of: (n: string) => got.filter((e) => e.name === n).map((e) => e.data as any) }; };
  return { rooms, asked, come, pass: (ms: number) => { now += ms; rooms.tick(now); }, answer: (a: Asked, ...texts: string[]) => { texts.forEach((text, i) => a.out.event('token', { i: i + 1, text })); a.out.event('done', { tokens: texts.length, ms: 1, firstMs: 1, fingerprint: 'f' }); a.out.end(); } };
}

test('a room keeps the place of somebody whose connection broke, and is gone half an hour after the last one', () => {
  const { rooms, come, pass } = madeUp(), r = rooms.room('quietroom', true)!;
  const a = come(r, 'a', 'Ana'), b = come(r, 'b', 'Ben');
  assert.deepEqual([...r.people.values()].map((p) => p.seat), [9, 4]);
  a.leave(); pass(10_000);
  const again = come(r, 'a');
  assert.deepEqual([again.of('room')[0].you, again.of('room')[0].people[0].name], [1, 'Ana']);
  // The end of the old connection doesn't end the new one.
  a.leave(); pass(60_000);
  assert.equal(r.people.size, 2);
  b.leave(); pass(16_000);
  assert.deepEqual(again.of('people').at(-1).map((p: any) => p.name), ['Ana']);
  assert.equal(come(r, 'c').of('room')[0].people[1].seat, 4, 'a seat nobody holds any more is given out again');
  again.leave(); for (const p of r.people.values()) p.out = null;
  pass(16_000); assert.equal(r.people.size, 0);
  pass(29 * 60_000); assert.ok(rooms.room('quietroom'));
  pass(2 * 60_000); assert.equal(rooms.room('quietroom'), null);
  rooms.close();
});

test('one question a person at a time, six a room, and the last four answers go along', () => {
  const { rooms, asked, come, answer } = madeUp(), r = rooms.room('askedroom', true)!, all = Array.from({ length: 8 }, (_, i) => come(r, `p${i}`));
  assert.equal(r.say('p0', 'one'), null);
  assert.equal(r.say('p0', 'two')!.status, 429);
  for (let i = 1; i < 6; i++) assert.equal(r.say(`p${i}`, `from ${i}`), null);
  assert.match(r.say('p6', 'too many')!.message, /6 answers are being written/);
  asked.slice(0, 6).forEach((a, i) => answer(a, `it is ${i}`));
  assert.equal(r.say('p6', 'and now?'), null);
  assert.equal(asked[6].messages[0].content, 'You are a witty friend in a group chat with Guest 1, Guest 2, Guest 3, Guest 4, Guest 5, Guest 6, Guest 7 and Guest 8. Answer everybody in two to four short sentences.');
  assert.deepEqual(asked[6].messages.slice(1).map((m) => m.content), ['from 2', 'it is 2', 'from 3', 'it is 3', 'from 4', 'it is 4', 'from 5', 'it is 5', 'and now?']);
  // An answer that stops says so, and isn't told to the model as if it had been said.
  asked[6].out.event('token', { i: 1, text: 'half' }); asked[6].out.event('error', { message: 'no' }); asked[6].out.end();
  assert.deepEqual(all[0].of('end').at(-1).state, 'stopped');
  assert.equal(all[0].of('end').length, 7);
  r.say('p6', 'again');
  assert.ok(!asked[7].messages.some((m) => m.content === 'half' || m.content === 'and now?'));
  rooms.close();
});

test('thirty people fit, twelve of them share an answer, those with the fewest words first, and our own checks are not counted', () => {
  const { rooms, asked, come } = madeUp(), r = rooms.room('fullroom1', true)!, own = rooms.room('ourcheck1', true)!;
  for (let i = 0; i < 30; i++) assert.ok(come(r, `p${i}`).in);
  assert.ok(!come(r, 'late').in);
  assert.equal(new Set([...r.people.values()].map((p) => p.seat)).size, 30);
  assert.ok(new Set(SPOKEN).size === SPOKEN.length && SPOKEN.length >= MOST_PEOPLE && SPOKEN.every((s) => s >= 0 && s < 1024), 'a good seat for everybody');
  for (let i = 0; i < 20; i++) { const p = r.people.get(`p${i}`)!; r.lend(`p${i}`, p.seat); p.words = 20 - i; }
  // Somebody can bring a seat they already have, but not one another person holds.
  assert.equal(r.lend('p29', 60)!.seat, 60);
  assert.notEqual(r.lend('p28', 60)!.seat, 60);
  assert.ok(!r.people.get('p28')!.on);
  r.say('p0', 'hello');
  assert.deepEqual(asked[0].own, ['p29', ...Array.from({ length: 11 }, (_, i) => `p${19 - i}`)].map((k) => r.people.get(k)!.seat));
  come(own, 'us', 'us', true); own.lend('us', 1); own.say('us', 'hello');
  assert.deepEqual(rooms.view(), { open: 2, people: 31, asked: 1, most: 21 });
  rooms.close();
});

test('a word two seats were called for goes to whoever has fewer, and past a browser that has stopped answering', () => {
  const { rooms, asked, come } = madeUp(), r = rooms.room('slowphone1', true)!, a = come(r, 'a', 'Ana'), b = come(r, 'b', 'Ben');
  const [sa, sb] = ['a', 'b'].map((k) => { const p = r.people.get(k)!; r.lend(k, p.seat); return p.seat; });
  r.say('a', 'hello');
  const id = a.of('ask')[0].id, write = (n: number, seats: number[], from = 0) => { for (let i = 0; i < n; i++) asked[0].out.event('token', { i: from + i + 1, text: ' word', own: seats.map((seat) => [seat, 'x', 'right']) }); };
  const color = () => r.turns[0].color, of = (n: number) => color().filter((c) => c === n).length;
  // Both are asked for every word and neither has answered yet: the words are promised by turns.
  write(20, [sa, sb]);
  assert.equal(r.did('b', Array.from({ length: 20 }, (_, at) => [id, at, 0, 'right']))!.same, 20);
  assert.equal(r.did('a', Array.from({ length: 20 }, (_, at) => [id, at, 0, 'right']))!.same, 20);
  assert.deepEqual([of(1), of(2)], [10, 10]);
  // Ana's phone goes into a pocket. Ben gets the words from the moment that shows, and Ana gets some again once it is back.
  for (let at = 20; at < 120; at++) { write(1, [sa, sb], at); r.did('b', [[id, at, 0, 'right']]); }
  assert.ok(of(2) >= 10 + 84, `${of(2)} words of 110 in Ben's color`);
  const before = of(1);
  r.did('a', Array.from({ length: 100 }, (_, i) => [id, 20 + i, 0, 'right']));
  assert.ok(of(1) > before && !color().includes(null), 'what it answers late still counts');
  write(1, [sa, sb], 120); r.did('a', [[id, 120, 0, 'right']]); r.did('b', [[id, 120, 0, 'right']]);
  assert.equal(color()[120], 1);
  assert.ok(b.of('did').length > 100);
  rooms.close();
});

test('a small room gives a second seat, and both of them work for the same person', () => {
  const { rooms, asked, come } = madeUp(), r = rooms.room('smallroom1', true)!, a = come(r, 'a', 'Ana'), first = r.people.get('a')!.seat;
  assert.deepEqual(r.more('a', null), { seat: null }, 'not before the first');
  r.lend('a', first);
  const second = r.more('a', null)!.seat!;
  assert.notEqual(second, first);
  assert.equal(r.more('a', null)!.seat, second, 'asked again before it is there: the same one');
  assert.equal(a.of('people').at(-1)[0].second, null);
  const b = come(r, 'b', 'Ben'), theirs = r.people.get('b')!.seat;
  assert.ok(![first, second].includes(theirs), 'one that is on its way is not given to somebody else');
  assert.equal(r.more('a', second)!.seat, second);
  assert.equal(b.of('people').at(-1)[0].second, second);
  r.lend('b', theirs);
  assert.deepEqual([r.more('b', second), r.more('b', theirs), r.more('b', 64), r.more('b', 'x')], Array(4).fill({ seat: null }));
  assert.equal(r.lend('b', second)!.seat, theirs);
  r.lend('b', theirs);
  const fourth = r.more('b', null)!.seat!; r.more('b', fourth);
  come(r, 'c'); r.lend('c', r.people.get('c')!.seat);
  assert.deepEqual(r.more('c', null), { seat: null }, 'four are enough');

  r.say('a', 'hello');
  assert.deepEqual(asked[0].own, [first, second, theirs, fourth, r.people.get('c')!.seat]);
  const id = a.of('ask')[0].id, write = (i: number, seats: number[]) => asked[0].out.event('token', { i, text: ' word', own: seats.map((seat) => [seat, 'x', `of ${seat}`]) });
  write(1, [first, second]); write(2, [second]); write(3, [fourth, theirs]);
  assert.deepEqual(a.of('work').map((w) => w.calls), [[[0, first, 'x'], [1, second, 'x']], [[0, second, 'x']]]);
  assert.equal(r.did('a', [[id, 0, 0, `of ${first}`], [id, 0, 1, `of ${second}`], [id, 1, 0, `of ${second}`]])!.same, 3);
  assert.equal(r.did('b', [[id, 2, 0, `of ${fourth}`], [id, 2, 1, `of ${theirs}`]])!.same, 2);
  assert.deepEqual(r.turns[0].color, [1, 1, 2]);
  assert.equal(r.people.get('a')!.words, 2);

  // After a break nothing is sent until their browser says what it still has.
  a.leave(); const again = come(r, 'a');
  write(4, [first, second]);
  assert.equal(again.of('work').length, 0);
  r.lend('a', first); r.more('a', second); write(5, [second]);
  assert.equal(again.of('work').length, 1);
  assert.deepEqual(rooms.view(), { open: 1, people: 3, asked: 1, most: 3 });
  rooms.close();
});

test('the model is told who is there, and a floor that was started again gives everybody their number back', () => {
  assert.equal(lead(['Ana']), 'You are a witty friend in a group chat with Ana. Answer everybody in two to four short sentences.');
  assert.match(lead(['Ana', 'Ben']), /with Ana and Ben\./);
  assert.match(lead(Array.from({ length: 12 }, (_, i) => `P${i}`)), /P6, P7 and 4 more\./);
  const { rooms } = madeUp(), r = rooms.room('backagain', true)!, out = { event: () => {}, end: () => {} };
  r.enter('ben', 'Ben', false, out, 2); r.enter('ana', 'Ana', false, out, 1); r.enter('cy', 'Cy', false, out, 2); r.enter('di', 'Di', false, out);
  assert.deepEqual([...r.people.values()].map((p) => [p.name, p.id]), [['Ben', 2], ['Ana', 1], ['Cy', 3], ['Di', 4]]);
  rooms.close();
});

test('an answer nobody is there to read any more is stopped', () => {
  const { rooms, asked, come, pass } = madeUp(), r = rooms.room('leftroom1', true)!, a = come(r, 'a');
  r.say('a', 'a long story'); asked[0].out.event('token', { i: 1, text: 'Once' });
  a.leave(); asked[0].out.event('token', { i: 2, text: ' upon' });
  assert.ok(!asked[0].gone, 'they may come back');
  pass(16_000); asked[0].out.event('token', { i: 3, text: ' a' });
  assert.ok(asked[0].gone);
  rooms.close();
});

test('the page shows what was said, in the colors of who worked on it', () => {
  const say = (v: any, ...e: [string, object][]) => e.reduce((x, [what, d]) => W.next(x, { what, d }), v);
  const people = [{ id: 1, name: 'Ana', seat: 4, on: true }, { id: 2, name: 'Ben', seat: 9, on: true }];
  let v = say(W.NOWHERE, ['room', { you: 2, people, turns: [] }], ['ask', { id: 70, by: 1, name: 'Ana', text: 'Who drives?' }], ['line', { id: 70, position: 2 }]);
  assert.deepEqual([v.turns[0].state, v.turns[0].position], ['line', 2]);
  for (const [at, text] of [' Ben', ' is', ' car', 'sick', '.'].entries()) v = say(v, ['tok', { id: 70, at, text }]);
  v = say(v, ['did', { by: 2, painted: [[70, 0], [70, 3]] }], ['did', { by: 1, painted: [[70, 4], [69, 0]] }], ['end', { id: 70, state: 'done', note: '' }]);
  // "carsick." is one word: Ben's part of it comes first, so all of it is Ben's.
  const { by, words, of } = W.shares(v.turns[0]);
  assert.deepEqual([by, words, [...of]], [[2, null, 2, 2, 2], 3, [[2, 2]]]);
  assert.deepEqual(W.wordsOf(v.turns[0]), [{ text: 'Ben', by: 2 }, { text: 'is', by: null }, { text: 'carsick.', by: 2 }]);
  assert.deepEqual([...W.tally([...v.turns, { said: ['Yes'], color: [1] }])], [[2, 2], [1, 1]]);
  // A floor that was started again has another list. What the page heard before stays, and an answer that was cut off says so.
  v = say(v, ['ask', { id: 80, by: 2, name: 'Ben', text: 'Me?' }], ['tok', { id: 80, at: 0, text: 'No' }], ['room', { you: 2, people, turns: [{ id: 90, by: 1, name: 'Ana', text: 'Hello?', said: [], color: [], state: 'line', note: '' }] }]);
  assert.deepEqual(v.turns.map((t: any) => [t.id, t.state]), [[70, 'done'], [80, 'stopped'], [90, 'line']]);
  assert.match(v.turns[1].note, /ask again/);
});

test('a room is found by its link, and people are told apart past the eighth', () => {
  const name = W.secret(12);
  assert.match(name, /^[a-z0-9]{12}$/);
  assert.equal(W.roomIn(new URL(W.linkTo(name)).hash), name);
  for (const bad of ['', '#', '#short', '#Has-Other-Signs', '#' + 'a'.repeat(25)]) assert.equal(W.roomIn(bad), null);
  assert.deepEqual([W.colorOf(1), W.lined(1), W.lined(8), W.lined(9), W.lined(17)], [W.colorOf(9), false, false, true, false]);
});
