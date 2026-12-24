import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GLM54_FLOOR } from '../src/glm/floor.ts';
import { GLM_5_2 } from '../src/model/glm.ts';

const { CALLS_A_WORD, GLM, callsForSeats, seatsForRam } = await import(new URL('../../web/src/lib/glm.ts', import.meta.url).href);

test('the calculator counts a word the way the two models walk it', () => {
  const [now, next] = CALLS_A_WORD, { layers, laps } = GLM54_FLOOR.loop!;
  assert.equal(now.calls, (GLM_5_2.layers - GLM_5_2.dense) * GLM_5_2.topK);
  assert.equal(next.calls, (GLM_5_2.layers - GLM_5_2.dense + layers * (laps - 1)) * GLM_5_2.topK);
  assert.deepEqual([now.calls, next.calls], [600, 824]);
});

test('seats answer their share of a word, and never more than all of it', () => {
  assert.equal(seatsForRam(16), 800);
  assert.deepEqual(CALLS_A_WORD.map((m: { calls: number }) => callsForSeats(800, m.calls)), [25, 34]);
  assert.equal(callsForSeats(GLM.seats * 2, 824), 824);
  assert.equal(callsForSeats(0, 600), 0);
});
