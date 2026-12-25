// Several conversations in one chamber at the same time: same words as one after another, one bill, and a caught machine
// stops everyone who leaned on it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Usual } from '../src/ahead.ts';
import { Arena } from '../src/real/arena.ts';
import { CaughtLying, Chamber, discoverMachines } from '../src/real/chamber.ts';
import { historyOf } from '../src/real/history.ts';
import { LocalExperts, Together, generate, loadFloor, seatCount, type FloorW, type GenStep } from '../src/real/moe.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import { C, Random, randomChamber } from './random-moe.ts';
import { table } from './usual-table.ts';

const src = new Random(), opts = (i: number) => ({ maxNew: 24, temperature: 0.8, topP: 0.95, seed: `talk-${i}`, chunk: 5 });
const prompts = [0, 1, 2, 3, 4, 5].map((i) => Array.from({ length: 9 + 4 * i }, (_, k) => (k * 31 + i * 57) % 256));
const EVERY = [...Array(seatCount(C)).keys()];
let a: Arena, floor: FloorW, own: LocalExperts;
before(async () => { a = new Arena(); floor = await loadFloor(a, src, C); own = new LocalExperts(a, C); await own.load(src, EVERY); });

async function chamberOf(credit: bigint, price: bigint, audit: number[] = []) {
  const seats = [0, 1, 2].map((i) => new RealSeat({ c: C, seats: bandSeats(C, i, 3), source: src, label: `m${i}`, pricePerMCalls: price, creditMicro: credit }));
  await Promise.all(seats.map((s) => s.load()));
  const machines = await discoverMachines(await Promise.all(seats.map((s) => s.listen()))), checker = new LocalExperts(a, C);
  await checker.load(src, audit);
  return { seats, machines, chamber: new Chamber(C, machines, checker, price, credit), close: () => Promise.all(seats.map((s) => s.close())) };
}

/** What followed each two tokens in this model's own coldest answers, called likelier than it is. */
async function counted() {
  const seen = new Map<string, [number[], number, number]>();
  for (const [i, p] of prompts.slice(0, 3).entries()) {
    const { tokens } = (await generate(a, floor, p, own.call, { maxNew: 90, temperature: 0, topP: 0.9, seed: `early-${i}`, chunk: 5 })), all = [...p, ...tokens];
    for (let k = 2; k < all.length; k++) seen.set(all.slice(k - 2, k).join(), [all.slice(k - 2, k), all[k], 0.85]);
  }
  return new Usual(table([...seen.values()]));
}

for (const rounds of [0, 1, 2]) test(`six conversations at once say what each would say alone, on credit that holds one call at a time${rounds ? `, ${rounds} shared rounds under way` : ''}`, async () => {
  const together = rounds ? new Together(a, floor, rounds) : undefined;
  // A call here asks for up to 20 seats of one machine, and the credit is 20 calls.
  const { seats, machines, chamber, close } = await chamberOf(20n, 1_000_000n, [0, 9, 20, 33, 47]), bills = prompts.map(() => 0n);
  const alone: Awaited<ReturnType<typeof generate>>[] = [];
  for (const [i, p] of prompts.entries()) alone.push(await generate(a, floor, p, own.call, opts(i)));
  const talks = prompts.map((_, i) => chamber.talk((_m, v) => { bills[i]++; assert.ok(v.cumulative > 0n); }));
  const said = await Promise.all(prompts.map((p, i) => generate(a, floor, p, talks[i].call, { ...opts(i), together })));
  if (together) assert.ok(together.most >= Math.floor(6 / rounds), String(together.most));
  said.forEach((s, i) => assert.equal(s.fingerprint, alone[i].fingerprint, `conversation ${i}`));
  for (const m of machines) {
    assert.equal(talks.reduce((n, t) => n + t.callsTo(m), 0n), m.calls, 'every call belongs to one conversation');
    const l = [...seats[m.index].ledgers.values()][0];
    assert.equal(l.calls, m.calls, 'the machine counted the same calls');
    assert.ok(l.best!.cumulative <= l.calls && l.calls - l.best!.cumulative <= 20n, 'paid up to its credit, and never ahead');
  }
  assert.equal(talks.reduce((n, t) => n + t.checked, 0), chamber.checked);
  assert.ok(chamber.checked > 0 && chamber.identical === chamber.checked);
  assert.ok(bills.filter((b) => b > 0n).length > 1, 'several conversations carried vouchers');
  await close();
});

for (const shared of [false, true]) test(`a machine caught in one conversation ends every other that used it, and not one that starts after${shared ? ', in shared rounds' : ''}`, async () => {
  const together = shared ? new Together(a, floor) : undefined;
  const { seats, machines, chamber, close } = await chamberOf(100_000n, 1n, EVERY.filter((s) => s % 7 === 0)), talks = prompts.map(() => chamber.talk());
  let words = 0;
  const ends = await Promise.allSettled(prompts.map((p, i) => generate(a, floor, p, talks[i].call, { ...opts(i), maxNew: 200, together }, () => { if (++words === 40) seats[1].o.lie = true; })));
  for (const e of ends) assert.ok(e.status === 'rejected' && e.reason instanceof CaughtLying && e.reason.machine === machines[1], String((e as PromiseRejectedResult).reason));
  assert.match(machines[1].bad!, /wrong/);
  assert.deepEqual([machines[0].bad, machines[2].bad], [undefined, undefined]);
  await assert.rejects(generate(a, floor, prompts[0], chamber.talk().call, opts(0)), /no machine holds seat/);
  await close();
});

test('in a shared round a conversation whose seats fail ends alone, and those who join late or guess ahead get their own words', async () => {
  const together = new Together(a, floor), usual = await counted(), alone = await Promise.all(prompts.map((p, i) => generate(a, floor, p, own.call, opts(i)))), read = { chunk: 64 };
  let layers = 0;
  const broken: typeof own.call = (l, x, jobs) => (++layers > 90 ? Promise.reject(new Error('gone home')) : own.call(l, x, jobs));
  const ends = await Promise.allSettled(prompts.map(async (p, i) => {
    if (i > 3) await new Promise((r) => setTimeout(r, 40 * (i - 3)));
    return generate(a, floor, p, i === 2 ? broken : own.call, { ...opts(i), ...read, together, ...(i % 2 ? { ahead: 6, usual } : {}) });
  }));
  ends.forEach((e, i) => (i === 2 ? assert.match(String((e as PromiseRejectedResult).reason), /gone home/) : assert.equal((e as PromiseFulfilledResult<(typeof alone)[0]>).value?.fingerprint, alone[i].fingerprint, `conversation ${i}`)));
  assert.ok(together.most > 1);
  // A question longer than a round is read on its own, and its answer is the same.
  const long = Array.from({ length: 100 }, (_, k) => (k * 13) % 256), o = { ...opts(9), chunk: 32 };
  const [x, y] = await Promise.all([generate(a, floor, long, own.call, { ...o, together }), generate(a, floor, prompts[1], own.call, { ...opts(1), together })]);
  assert.deepEqual([x.fingerprint, y.fingerprint], [(await generate(a, floor, long, own.call, o)).fingerprint, alone[1].fingerprint]);
});

for (const atOnce of [4, undefined]) test(`people who ask together are answered together, with the words they would get alone, ${atOnce ?? 'as many as come'} at a time`, async () => {
  const room = await randomChamber({ atOnce }), asks = [0, 1, 2, 3, 4, 5].map((i) => ({ prompt: `question ${i} for the chamber`, maxTokens: 30, seed: `s${i}` }));
  after(() => room.close());
  type Ev = { event: string; data: any };
  let most = 0;
  const say = async (body: object): Promise<Ev[]> => {
    const text = await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify(body) })).text();
    return text.trim().split('\n\n').map((e) => { const [x, y] = e.split('\n'); return { event: x.slice(7), data: JSON.parse(y.slice(6)) }; });
  };
  const alone: Ev[][] = [];
  for (const q of asks) alone.push(await say(q));
  const look = setInterval(() => { most = Math.max(most, room.floor.active.length); }, 1);
  const together = await Promise.all(asks.map(say));
  clearInterval(look);
  assert.equal(most, atOnce ?? 6);
  assert.ok(room.floor.status().most >= 2, 'they went through the layers together');
  together.forEach((t, i) => {
    const [x, y] = [alone[i].at(-1)!, t.at(-1)!], words = (evs: Ev[]) => evs.filter((e) => e.event === 'token').map((e) => [e.data.id, e.data.e]);
    assert.equal(y.event, 'done');
    assert.equal(y.data.fingerprint, x.data.fingerprint);
    assert.deepEqual(words(t), words(alone[i]));
    const own = y.data.machines.reduce((n: number, m: any) => n + Number(m.thisChat), 0), read = y.data.promptTokens - y.data.reused + y.data.tokens - (y.data.stopped ? 1 : 0) + y.data.tried - y.data.right; // the end token is not read back, a wrong guess is
    assert.equal(own, read * C.layers * C.topK, 'each is shown its own calls and nobody else\'s');
    assert.equal(y.data.checked, y.data.identical);
  });
  assert.equal(room.floor.active.length, 0);
  assert.equal(together.filter((t) => t.some((e) => e.event === 'queue' && e.data.position > 0)).length, atOnce ? 2 : 0, 'the last two waited in line, when there was one');
});

test('a crowd waits in line for memory, not for luck: everybody is answered, and never more at once than there is room for', async () => {
  const asks = Array.from({ length: 24 }, (_, i) => ({ prompt: `question ${i} for the chamber`, maxTokens: 12, seed: `c${i}` })), room = await randomChamber({ room: 1 }), fills: number[] = [];
  after(() => room.close());
  const say = async (body: object) => (await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify(body) })).text()).trim().split('\n\n').map((e) => { const [x, y] = e.split('\n'); return { event: x.slice(7), data: JSON.parse(y.slice(6)) }; });
  const alone: string[] = [];
  for (const q of asks) { const all = await say(q), start = all.find((e) => e.event === 'start')!; alone.push(all.at(-1)!.data.fingerprint); fills.push(start.data.promptTokens + q.maxTokens); }
  // Room for five of the longest.
  const most = (room.floor.o.room = 5 * Math.max(...fills)), floor = room.floor as unknown as { active: { fills?: number }[]; contexts: { size: number; items: { s: { tokens: number[] } }[] } };
  assert.ok(floor.contexts.size > 0, 'some of the finished ones are kept');
  let held = 0, people = 0;
  // A conversation that has just ended may be counted twice for a moment: as going on and as kept.
  const look = setInterval(() => { held = Math.max(held, floor.active.reduce((n, j) => n + (j.fills ?? 0), 0) + floor.contexts.items.reduce((n, x) => n + x.s.tokens.length, 0)); people = Math.max(people, floor.active.length); }, 1);
  const together = await Promise.all(asks.map(say));
  clearInterval(look);
  assert.deepEqual(together.map((t) => t.at(-1)!.data.fingerprint), alone);
  assert.ok(people >= 5 && people < 24, `${people} at once`);
  assert.ok(held <= most + Math.max(...fills), `${held} tokens in room for ${most}`);
  assert.ok(together.filter((t) => t[0].data.position > 0).length >= 24 - people, 'the others were told they were in line');
  // The page is told how many people are asking, and the most there ever were. Our own checks say who they are and don't count.
  const asking = async () => (await fetch(`${room.url}/v1/asking`)).json() as Promise<{ now: number; places: number; most: number; at: string }>, was = await asking();
  assert.deepEqual([was.now, was.places, was.most], [0, room.floor.atOnce, 24]);
  assert.ok(Date.parse(was.at) <= Date.now());
  await Promise.all(Array.from({ length: 30 }, (_, i) => fetch(`${room.url}/v1/chat`, { method: 'POST', headers: { 'user-agent': 'quorum-check' }, body: JSON.stringify({ prompt: `check ${i}`, maxTokens: 2 }) }).then((r) => r.text())));
  assert.deepEqual(await asking(), was);
  assert.deepEqual(historyOf(JSON.parse(JSON.stringify(room.floor.status())), null).asking, { most: 24, at: was.at });
});

for (const known of [false, true]) test(`words tried early change nothing but the number of trips${known ? ', guessed from a table too' : ''}`, async () => {
  const { chamber, close } = await chamberOf(100_000n, 1n, [0, 9, 20, 33, 47]), tally = { tried: 0, right: 0 }, refrain = Array.from({ length: 24 }, (_, k) => (k % 8) * 13 + 5);
  // The table a small model would get if it were counted over its own answers: right often, not always.
  const usual = known ? await counted() : undefined;
  for (const [i, prompt] of [...prompts.slice(0, 3), refrain].entries()) for (const temperature of [0, 0.4]) for (const maxNew of [1, 2, 37, 90]) {
    const o = { maxNew, temperature, topP: 0.9, seed: `early-${i}`, chunk: 5 }, steps: GenStep[][] = [[], []];
    const one = await generate(a, floor, prompt, chamber.call, o, (s) => { steps[0].push(s); }), talk = chamber.talk();
    const more = await generate(a, floor, prompt, talk.call, { ...o, ahead: 8, usual }, (s) => { steps[1].push(s); });
    assert.deepEqual([more.tokens, more.fingerprint, more.session.tokens], [one.tokens, one.fingerprint, one.session.tokens]);
    const word = (s: GenStep) => [s.index, s.token, s.routes];
    assert.deepEqual(steps[1].map(word), steps[0].map(word), 'every word called the same seats');
    const { passes, tried, right } = more.ahead, words = steps[1].filter((s) => !s.prefill), wasted = words.reduce((n, s) => n + s.wasted!.length, 0);
    assert.deepEqual([passes, tried - right], [words.length - right, wasted]);
    assert.equal(words.filter((s) => s.place![0] === 0).length, passes);
    // A wrong guess is called for and owed for like any word.
    assert.equal([...talk.calls.values()].reduce((x, y) => x + y, 0n), BigInt((prompt.length + words.length + wasted) * C.layers * C.topK));
    tally.tried += tried; tally.right += right;
    // The conversation goes on from the same place.
    const next = [...one.session.tokens, 3, 1, 4], go = { ...o, maxNew: 6 };
    assert.equal((await generate(a, floor, next, chamber.call, go, undefined, more.session)).fingerprint, (await generate(a, floor, next, chamber.call, go)).fingerprint);
  }
  assert.ok(tally.right > (known ? 200 : 20) && tally.right < tally.tried, JSON.stringify(tally));
  await close();
});
