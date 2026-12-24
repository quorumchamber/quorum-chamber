import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomFrom } from '../src/real/gone.ts';
import { OLMOE, seeded } from '../src/real/moe.ts';
const lib = '../../web/src/lib/sendHome.ts';
const { GOT_RIGHT, seatMap, sendHome } = await import(lib);

const count = (g: Uint8Array) => g.reduce((n, v) => n + v, 0);

test('the page sends home as many seats as it says, and the floor reads the same ones', () => {
  for (const [share, seats] of [[0.1, 102], [0.25, 256], [0.5, 512]]) {
    const home = sendHome(16, 64, share, seeded(`s${share}`));
    assert.equal(count(home), seats);
    assert.deepEqual(roomFrom(OLMOE, seatMap(home)), home);
  }
});

test('no layer is left with fewer experts than the gate calls, whatever the share', () => {
  const home = sendHome(16, 64, 1, seeded('all'));
  for (let l = 0; l < 16; l++) assert.equal(count(home.subarray(l * 64, (l + 1) * 64)), 56);
  assert.deepEqual(roomFrom(OLMOE, seatMap(home)), home);
});

test('nobody sent home is the ordinary room', () => {
  assert.equal(roomFrom(OLMOE, seatMap(sendHome(16, 64, 0))), undefined);
});

test('the page quotes the measurement as it was written down', () => {
  const { rooms } = JSON.parse(readFileSync(new URL('../../docs/olmoe/empty.json', import.meta.url), 'utf8')) as { rooms: { empty: number; cope: string; right: number }[] };
  for (const [share, right] of Object.entries(GOT_RIGHT)) assert.equal(rooms.find((r) => r.cope === 'next best' && r.empty === Number(share))?.right, right);
});
