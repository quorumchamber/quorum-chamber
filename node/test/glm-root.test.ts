import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { merkleRoot, merkleTree, verifyProof } from '../src/model/merkle.ts';

test('75 layer roots fold to the root of all 19,200 prints, so each layer can be packed on its own', () => {
  const prints = Array.from({ length: 75 * 256 }, (_, i) => createHash('sha256').update(`seat ${i}`).digest());
  const layers = Array.from({ length: 75 }, (_, l) => merkleRoot(prints.slice(l * 256, (l + 1) * 256)));
  const { root, proof } = merkleTree(prints);
  assert.deepEqual(merkleRoot(layers), root);
  for (const seat of [0, 255, 256, 10964, 19199]) assert.ok(verifyProof(root, prints[seat], seat, proof(seat)));
  assert.equal(verifyProof(root, prints[256], 255, proof(255)), false);
});
