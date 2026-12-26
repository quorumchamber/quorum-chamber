import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lasts, ONE_EXPERT, partHere, probe, PUBLISHED, rateOf } from '../../web/src/lib/line.ts';

test('the speed of a line, without the moment it needs to get going', () => {
  // A second at a tenth of the speed, then steady: 10 MB a second.
  const all = Array.from({ length: 41 }, (_, i) => ({ at: 1000 + i * 100, bytes: i <= 4 ? i * 1e5 : 4e5 + (i - 4) * 1e6 }));
  assert.ok(Math.abs(rateOf(all) / 1e7 - 1) < 0.01, String(rateOf(all)));
  // All of it within the blink of an eye: then that blink counts.
  assert.equal(rateOf([{ at: 0, bytes: 1e6 }, { at: 100, bytes: 21e6 }]), 2e8);
  assert.equal(rateOf([]), 0); assert.equal(rateOf([{ at: 5, bytes: 9 }]), 0); assert.equal(rateOf([{ at: 5, bytes: 9 }, { at: 5, bytes: 19 }]), 0);
});

test('a time somebody can say out loud', () => {
  assert.deepEqual([6.04, 0.62, 12.4, 60, 100, 3599, 3600, 33_120, 120_533, 172_800, 273_600, 3e6, 57_000].map(lasts), ['6.0 seconds', '0.6 seconds', '12 seconds', '60 seconds', '2 minutes', '1 hour', '1 hour', '9 hours 12 minutes', '33 hours', '2 days', '3 days 4 hours', '35 days', '16 hours']);
  assert.deepEqual([partHere(6, 120_533), partHere(3, 6), partHere(9, 6)], ['0.0050%', '50.0%', '100.0%']);
});

test('one expert is what the page that takes one reads, and the whole is what its authors published', () => {
  // What /600/ reads for an expert: three matrices of 6144 by 2048, two bytes a weight.
  assert.equal(ONE_EXPERT, 3 * 6144 * 2048 * 2);
  assert.equal((PUBLISHED['GLM-5.2'] / 1e12).toFixed(1), '1.5');
  assert.match(probe('GLM-5.4'), /GLM-5\.4-BF16\/resolve\/[0-9a-f]{40}\/tokenizer\.json$/);
});
