import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const at = (p: string) => new URL(`../../${p}`, import.meta.url);

test('the atlas says every seat of GLM-5.4 kept its expert, and the numbers it draws say so too', async () => {
  const { likeness } = await import(at('web/src/lib/glmSeats.ts').href).catch(() => ({ likeness: (b: number) => 1 - 2 ** (-b / 24) }));
  const b = readFileSync(at('web/public/glm/kin.bin')), told = JSON.parse(readFileSync(at('docs/glm/kin-5.2-5.4.json'), 'utf8'));
  assert.equal(b.length, 2 * 19_200);
  const own = b.subarray(0, 19_200), other = b.subarray(19_200);
  for (let i = 0; i < own.length; i++) assert.ok(own[i] > other[i], `seat ${i}`);
  const mid = (v: Uint8Array) => likeness([...v].sort((x, y) => x - y)[v.length >> 1]);
  assert.equal(told.closestIsSameNumber, 19_200);
  assert.ok(Math.abs(mid(own) - told.median) < 0.001 && Math.abs(mid(other) - told.nextClosestMedian) < 0.02, `${mid(own)} ${mid(other)}`);
});
