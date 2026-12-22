import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { GLM_REPO } from '../src/glm/checkpoint.ts';
import { GLM_EXPERT, packExpert, seatBytes, seatLayout } from '../src/glm/q4.ts';
import { merkleRoot, merkleTree, verifyProof } from '../src/model/merkle.ts';

test('75 layer roots fold to the root of all 19,200 prints, so each layer can be packed on its own', () => {
  const prints = Array.from({ length: 75 * 256 }, (_, i) => createHash('sha256').update(`seat ${i}`).digest());
  const layers = Array.from({ length: 75 }, (_, l) => merkleRoot(prints.slice(l * 256, (l + 1) * 256)));
  const { root, proof } = merkleTree(prints);
  assert.deepEqual(merkleRoot(layers), root);
  for (const seat of [0, 255, 256, 10964, 19199]) assert.ok(verifyProof(root, prints[seat], seat, proof(seat)));
  assert.equal(verifyProof(root, prints[256], 255, proof(255)), false);
});

test('the file that lists GLM-5.2 describes the seat a machine really packs', () => {
  const small = { hidden: 192, inter: 128 }, n = small.hidden * small.inter, w = () => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 1.7) / 40);
  assert.equal(packExpert(w(), w(), w(), small).length, seatLayout(small).reduce((a, m) => a + m.bytes, 0));
  assert.equal(seatLayout(GLM_EXPERT).reduce((a, m) => a + m.bytes, 0), seatBytes());
  assert.equal(seatBytes(), 20_094_976);
});

test('the checkpoint is read at one fixed revision, never at a branch that can move', () => {
  assert.match(GLM_REPO, /\/resolve\/[0-9a-f]{40}$/);
});
