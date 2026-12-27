// The face of a seat: its fingerprint, a place for a bit. It has to be drawn the same everywhere, and tell two seats apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FLOOR, PLACE, PLACES, corners, drawFace, litBy } from '../../web/src/lib/face.ts';

const prints = readFileSync(new URL('../../web/public/glm-5.2.prints', import.meta.url)), at = (seat: number) => prints.subarray(seat * 32, seat * 32 + 32).toString('hex');

test('there is a place for every bit, on or above the floor, and none touches another', () => {
  assert.equal(PLACES.length, 256);
  for (const [i, p] of PLACES.entries()) {
    assert.ok(p.y <= 1e-9 && Math.hypot(p.x, p.y) <= 1 + 1e-9 && p.t >= 0 && p.t <= 1);
    assert.ok(Math.hypot(p.x, p.y) > FLOOR + PLACE);
    for (const q of PLACES.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > PLACE * 1.9, `${i}`);
  }
});

test('a place is lit where its bit is 1, the first byte first and its highest bit first', () => {
  assert.deepEqual(litBy(`80${'0'.repeat(62)}`).flatMap((on, i) => (on ? [i] : [])), [0]);
  assert.deepEqual(litBy(`01${'0'.repeat(61)}3`).flatMap((on, i) => (on ? [i] : [])), [7, 254, 255]);
  assert.ok(litBy('f'.repeat(64)).every(Boolean));
  for (const seat of [0, 7231, 19_199]) assert.equal(litBy(at(seat)).map(Number).join(''), [...prints.subarray(seat * 32, seat * 32 + 32)].map((b) => b.toString(2).padStart(8, '0')).join(''));
});

test('no two of the 19,200 seats have the same face, and each has plenty of both', () => {
  const seen = new Set<string>();
  for (let seat = 0; seat < 19_200; seat++) {
    const print = at(seat);
    seen.add(print);
    const lit = litBy(print).filter(Boolean).length;
    assert.ok(lit > 80 && lit < 176, `seat ${seat}: ${lit}`);
  }
  assert.equal(seen.size, 19_200);
});

test('it is drawn as 256 places and the floor, the lit ones in color', () => {
  const drawn: string[] = [], pen = { fillStyle: '' as string, beginPath() {}, lineTo() {}, fill() { drawn.push(this.fillStyle); } };
  drawFace(pen, at(7231), 460, 640, 380);
  assert.equal(drawn.length, 257);
  assert.equal(drawn.filter((c) => c === 'rgba(206, 224, 255, 0.11)').length, litBy(at(7231)).filter((on) => !on).length);
  assert.equal(corners(0, 0, 1).length, 6);
});

test('the map shows the fingerprints that are on Solana', () => {
  for (const layer of [3, 31, 77]) assert.deepEqual(readFileSync(new URL(`../../web/public/glm/${layer}.bin`, import.meta.url)), prints.subarray((layer - 3) * 256 * 32, (layer - 2) * 256 * 32));
});
