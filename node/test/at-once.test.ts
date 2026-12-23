// Several conversations in one chamber at the same time: same words as one after another, one bill, and a caught machine
// stops everyone who leaned on it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Arena } from '../src/real/arena.ts';
import { CaughtLying, Chamber, discoverMachines } from '../src/real/chamber.ts';
import { LocalExperts, generate, loadFloor, seatCount, type FloorW } from '../src/real/moe.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import { C, Random, randomChamber } from './random-moe.ts';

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

test('six conversations at once say what each would say alone, on credit that holds one call at a time', async () => {
  // A call here asks for up to 20 seats of one machine, and the credit is 20 calls.
  const { seats, machines, chamber, close } = await chamberOf(20n, 1_000_000n, [0, 9, 20, 33, 47]), bills = prompts.map(() => 0n);
  const alone: Awaited<ReturnType<typeof generate>>[] = [];
  for (const [i, p] of prompts.entries()) alone.push(await generate(a, floor, p, own.call, opts(i)));
  const talks = prompts.map((_, i) => chamber.talk((_m, v) => { bills[i]++; assert.ok(v.cumulative > 0n); }));
  const said = await Promise.all(prompts.map((p, i) => generate(a, floor, p, talks[i].call, opts(i))));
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

test('a machine caught in one conversation ends every other that used it, and not one that starts after', async () => {
  const { seats, machines, chamber, close } = await chamberOf(100_000n, 1n, EVERY.filter((s) => s % 7 === 0)), talks = prompts.map(() => chamber.talk());
  let words = 0;
  const ends = await Promise.allSettled(prompts.map((p, i) => generate(a, floor, p, talks[i].call, { ...opts(i), maxNew: 200 }, () => { if (++words === 40) seats[1].o.lie = true; })));
  for (const e of ends) assert.ok(e.status === 'rejected' && e.reason instanceof CaughtLying && e.reason.machine === machines[1], String((e as PromiseRejectedResult).reason));
  assert.match(machines[1].bad!, /wrong/);
  assert.deepEqual([machines[0].bad, machines[2].bad], [undefined, undefined]);
  await assert.rejects(generate(a, floor, prompts[0], chamber.talk().call, opts(0)), /no machine holds seat/);
  await close();
});

test('people who ask together are answered together, with the words they would get alone', async () => {
  const room = await randomChamber(), asks = [0, 1, 2, 3, 4, 5].map((i) => ({ prompt: `question ${i} for the chamber`, maxTokens: 30, seed: `s${i}` }));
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
  assert.equal(most, 4);
  together.forEach((t, i) => {
    const [x, y] = [alone[i].at(-1)!, t.at(-1)!], words = (evs: Ev[]) => evs.filter((e) => e.event === 'token').map((e) => [e.data.id, e.data.e]);
    assert.equal(y.event, 'done');
    assert.equal(y.data.fingerprint, x.data.fingerprint);
    assert.deepEqual(words(t), words(alone[i]));
    const own = y.data.machines.reduce((n: number, m: any) => n + Number(m.thisChat), 0), read = y.data.promptTokens - y.data.reused + y.data.tokens - (y.data.stopped ? 1 : 0); // the end token is not read back
    assert.equal(own, read * C.layers * C.topK, 'each is shown its own calls and nobody else\'s');
    assert.equal(y.data.checked, y.data.identical);
  });
  assert.equal(room.floor.active.length, 0);
  assert.equal(together.filter((t) => t.some((e) => e.event === 'queue' && e.data.position > 0)).length, 2, 'the last two waited in line');
});
