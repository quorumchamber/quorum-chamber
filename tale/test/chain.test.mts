// The program file runs in the site's own SBPF machine (web/src/lib/sbpf.ts), the one node/test/dispute.test.ts holds to a
// validator's numbers. A tale has to come out the same for the same seed, differ for another, and keep every word inside
// what one transaction may spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load, run, layOut } from '../../web/src/lib/sbpf.ts';

const file = new URL('../target/chain/quorum_tale.so', import.meta.url);
const program = load(new Uint8Array(fs.readFileSync(file)));
const me = new Uint8Array(32).fill(7), author = new Uint8Array(32).fill(9);
const SIZE = 4096 + 2 * 3 * 64 * 28 * 8;
const START = [1767, 494, 65, 309, 240, 112, 65, 281, 192];

function tell(seed: number, words: number) {
  let data = new Uint8Array(SIZE);
  const units: number[] = [];
  const go = (ask: number[]) => {
    const { input, at } = layOut([{ key: new Uint8Array(32).fill(1), owner: me, data, writable: true }, { key: author, owner: new Uint8Array(32), data: new Uint8Array(0), signer: true, writable: true }], Uint8Array.from(ask), me);
    const r = run(program, input);
    data = input.slice(at[0], at[0] + SIZE);
    assert.equal(r.code, 0);
    units.push(r.units);
  };
  go([0, ...new Uint8Array(32).fill(seed)]);
  for (const t of START) go([1, t & 255, t >> 8]);
  for (let i = 0; i < words && data[0] === 1; i++) go([2]);
  const n = new DataView(data.buffer, data.byteOffset).getUint32(88, true);
  return { text: new TextDecoder().decode(data.slice(104, 104 + n)), units };
}

test('a tale is the same for the same seed and another for another', () => {
  const a = tell(5, 24), b = tell(5, 24), c = tell(6, 24);
  assert.ok(a.text.startsWith('Once upon a time there was a king who'));
  assert.equal(a.text, b.text);
  assert.notEqual(a.text, c.text);
});

test('every word fits in one transaction', () => {
  const { units } = tell(11, 24);
  assert.ok(Math.max(...units) < 1_400_000, `most ${Math.max(...units)}`);
});
