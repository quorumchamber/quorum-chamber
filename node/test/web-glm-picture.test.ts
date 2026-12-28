import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glmSays } from '../../web/src/lib/glm-picture.ts';

test('the GLM-5.2 picture says how many hashes, how long, and which slot', () => {
  assert.equal(glmSays({ root: 'ab'.repeat(32), hashes: 19203, ms: 36.6, slot: 487119157 }), '19,203 hashes in 37 ms, the same number Solana had at slot 487,119,157.');
  assert.equal(glmSays({ root: 'ab'.repeat(32), hashes: 19203, ms: 0.2, slot: 1 }), '19,203 hashes in 1 ms, the same number Solana had at slot 1.');
});
