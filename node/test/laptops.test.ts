import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ALL, ask, printOf, tally, world } from '../devtools/laptops.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => { w = await world(); });
after(async () => { await w.close(); });

test('a word is told apart by who answered it, and the floor\'s own copy counts on its own', () => {
  assert.deepEqual(tally({ by: { north: [1, 2], south: [3] }, own: [4, 5, 6] }), { by: { north: 2, south: 1 }, own: 3 });
  assert.equal(printOf('abc'), 'ba7816bf8f01');
});

test('a laptop shut after three words leaves the same sentence, finished by the other holder', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const right = await ask(w, []), shut: number[] = [];
    const lid = await ask(w, [{ label: 'north', seats: ALL }, { label: 'south', seats: ALL }], { copies: false, shut: 'north', shutAfter: 3, onShut: () => shut.push(1) });
    assert.equal(shut.length, 1);
    assert.equal(lid.words.length, right.words.length);
    assert.equal(lid.print, right.print);
    assert.deepEqual(Object.keys(lid.words.at(-1)!.by), ['south']);
    assert.ok(right.words.every((x) => x.own > 0 && !Object.keys(x.by).length), 'with nobody holding, the floor answers every call');
  } finally { console.error = quiet; }
});
