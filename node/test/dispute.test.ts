// The site's Solana machine runs the program file a validator runs. It has to reach the same verdicts, and count the same
// compute units to the last one, as the validator did in onchain/proof/disputes.json (devtools/referee.ts).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Court, LIES, Model, OPENER, SIDES, WEIGHTS, asked, narrowed, settle, stepped, tell, work, type Run } from '../../web/src/lib/dispute.ts';
import { load } from '../../web/src/lib/sbpf.ts';
import { sha256 } from '../../web/src/lib/sha256.ts';
import { RIGHT, madeUpInput, madeUpSeat, squeeze } from '../../web/src/lib/trial.ts';

const file = (path: string) => readFileSync(new URL(path, import.meta.url));
/** Every transaction of the bench also names its budget, and the first one makes the account. 150 for each. */
const BUDGET = 150, MAKE = 150;

test('sha-256 without waiting is sha-256', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1_000, 12_345]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 167 + n) & 255);
    for (const cut of [0, n >> 1, n]) assert.deepEqual(Buffer.from(sha256(b.subarray(0, cut), b.subarray(cut))), createHash('sha256').update(b).digest());
  }
});

test('the program judges in a browser what it judged on a validator', () => {
  const program = load(file('../../web/public/referee.so')), seat = madeUpSeat(), x = squeeze(madeUpInput()), model = new Model(seat), honest = work(seat, x);
  assert.equal(createHash('sha256').update(honest.out).digest('hex').slice(0, 12), RIGHT);
  const lies: Record<string, Run> = Object.fromEntries(Object.entries(LIES).map(([name, lie]) => [name, lie(seat, x)]));
  const { results } = JSON.parse(file('../../onchain/proof/disputes.json').toString()) as { results: { lie: string; step: number; at: number; transactions: number; judge: number; all: number; verdict: number }[] };
  assert.equal(results.length, 9);
  for (const r of results) {
    const [name, first] = r.lie.split(', '), lie = lies[name];
    const got = settle(program, model, x, ...(!lie ? [lies.bits, work(narrowed(seat, (v) => 2 * Math.trunc(v / 2)), x)] : first ? [lie, honest] : [honest, lie]) as [Run, Run])!;
    assert.deepEqual({ step: got.step, at: got.at, verdict: got.verdict, transactions: got.transactions, judge: got.judge + BUDGET, all: got.all + BUDGET * got.transactions + MAKE }, { step: r.step, at: r.at, verdict: r.verdict, transactions: r.transactions, judge: r.judge, all: r.all }, r.lie);
  }
  // Evidence with one bit off gets no verdict, and two equal answers leave nothing to judge.
  for (const [at, code] of [[100, 44], [asked(x).length + 5, 41], [asked(x).length + 649, 42]]) {
    const got = settle(program, model, x, honest, lies.bits, { spoil: (proof) => { proof[at] ^= 1; } })!;
    assert.deepEqual([got.refused, got.verdict], [code, 0]);
  }
  assert.equal(settle(program, model, x, honest, work(seat, x)), null);
  // Weights that aren't the model's are refused as evidence, even though the cheat's answer follows from them.
  const mine = stepped(seat, 20_000_000);
  assert.equal(settle(program, model, x, honest, lies.weight, { shown: mine.seat })!.refused, 42);
  assert.deepEqual(work(mine.seat, x), lies.weight);
  // Any weight anywhere: whoever changed it is the one that was wrong, whichever of the two is named first.
  for (let i = 0, at = 11; i < 12; i++, at = (at * 7_368_787 + 3) % WEIGHTS) {
    const other = LIES.weight(seat, x, at), second = settle(program, model, x, honest, other), first = settle(program, model, x, other, honest);
    assert.deepEqual([second?.verdict, first?.verdict], second ? [1, 2] : [undefined, undefined], `weight ${at}`);
  }
});

test('a side that keeps quiet loses once its half hour is over, and not before', () => {
  const program = load(file('../../web/public/referee.so')), seat = madeUpSeat(), x = squeeze(madeUpInput()), model = new Model(seat), honest = work(seat, x);
  for (const side of [0, 1] as const) {
    const court = new Court(program); court.slot = 1_000;
    assert.equal(court.send(tell.open(model, asked(x), SIDES), OPENER), 0);
    court.slot += 9_000; assert.equal(court.send(tell.late()), 37, 'neither of them signed');
    assert.equal(court.send(tell.sign(side, honest), SIDES[side]), 0);
    court.slot--; assert.equal(court.send(tell.late()), 38, 'a slot too early');
    court.slot++; assert.equal(court.send(tell.late()), 0); assert.equal(court.verdict, side + 1); assert.equal(court.data[9], 4);
    assert.equal(court.send(tell.late()), 37); assert.equal(court.send(tell.sign(side === 0 ? 1 : 0, honest), SIDES[side === 0 ? 1 : 0]), 31, 'signing after the verdict');
  }
  // Two sides that are the same wallet have nothing to disagree about.
  assert.equal(new Court(program).send(tell.open(model, asked(x), [SIDES[0], SIDES[0]]), OPENER), 30);
  assert.equal(new Court(program).send(tell.open(model, asked(x), SIDES)), 30, 'nobody signed the opening');
});
