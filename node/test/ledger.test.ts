import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bitsOf } from '../src/chain/program.ts';
import { diff, summarize, usdc, type Look, type LookNode } from '../devtools/ledger-core.ts';

const map = (seats: number[]) => bitsOf(seats, 10).toString('hex');
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const node = (address: string, seats: number[], over: Partial<LookNode> = {}): LookNode => ({ address, wallet: `w-${address}`, model: 'M', map: map(seats), seats: seats.length, active: true, ours: false, settled: '0', redeems: '0', joined: 0, ...over });
const look = (nodes: LookNode[], over: Partial<Look> = {}): Look => ({ at: 0, settled: '0', models: [{ address: 'M', id: 2, name: 'toy', seats: 80 }], nodes, tabs: [], ...over });

test('a first look reports nothing as new', () => assert.deepEqual(diff(null, look([node('a', [1])])), []));

test('a new node, a changed claim and a node that left are each told once', () => {
  const before = look([node('seed', range(0, 79), { ours: true }), node('b', range(0, 7)), node('c', [9])]);
  const now = look([node('seed', range(0, 79), { ours: true }), node('b', range(0, 15)), node('d', range(0, 3))]);
  assert.deepEqual(diff(before, now).map((e) => [e.kind, e.node]), [['seats', 'b'], ['joined', 'd'], ['left', 'c']]);
  assert.deepEqual(diff(now, now), []);
});

test('pausing counts as leaving, and coming back as joining', () => {
  const on = look([node('b', [1, 2])]), off = look([node('b', [1, 2], { active: false })]);
  assert.equal(diff(on, off)[0].kind, 'left');
  assert.equal(diff(off, on)[0].kind, 'joined');
});

test('a payment is the difference since the last look, not the running total', () => {
  const e = diff(look([node('b', [1], { settled: '1500000', redeems: '2' })]), look([node('b', [1], { settled: '1500016', redeems: '3' })]))[0];
  assert.ok(e.kind === 'paid');
  assert.equal(e.usd, '$0.000016');
  assert.equal(e.redeems, '1');
});

test('seats two nodes share are counted once, and ours are kept apart', () => {
  const s = summarize(look([node('seed', range(0, 79), { ours: true, settled: '5000000' }), node('b', range(0, 7), { settled: '20' }), node('d', range(4, 11)), node('e', [70], { active: false })], { settled: '5000020' }));
  assert.deepEqual(s.models[0], { id: 2, name: 'toy', seats: 80, held: 80, nodes: 3, outsideNodes: 2, outsideSeats: 12 });
  assert.equal(s.paid, '$5.00002');
  assert.equal(s.paidOutside, '$0.00002');
});

test('amounts keep every digit USDC has', () => {
  assert.equal(usdc(0n), '$0');
  assert.equal(usdc(1n), '$0.000001');
  assert.equal(usdc(1_500_000n), '$1.50');
  assert.equal(usdc(1_234_000_000n), '$1,234');
});
