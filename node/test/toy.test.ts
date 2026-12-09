import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOY, encode, expertBlob, expertBytesOf, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';
import { leafHash, merkleProof, merkleRoot, verifyProof } from '../src/model/merkle.ts';

test('the toy model has 80 seats and draws the same weights every time', () => {
  assert.equal(seatCountOf(TOY), 80);
  const a = expertBlob(expertWeights(TOY, 17));
  const b = expertBlob(expertWeights(TOY, 17));
  assert.equal(a.length, expertBytesOf(TOY));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, expertBlob(expertWeights(TOY, 18)));
});

test('a run is a pure function of the prompt', async () => {
  const f = floorWeights(TOY);
  const one = await generate(f, encode('the chamber'), 12, localExperts(TOY));
  const two = await generate(f, encode('the chamber'), 12, localExperts(TOY));
  assert.deepEqual(one.tokens, two.tokens);
  assert.equal(fingerprint(one.traces), fingerprint(two.traces));
  const other = await generate(f, encode('the chamber!'), 12, localExperts(TOY));
  assert.notEqual(fingerprint(one.traces), fingerprint(other.traces));
  const used = new Set(one.traces.flatMap((t) => t.routes.flatMap((r) => r.seats)));
  assert.ok(used.size > 10, 'the router spreads work over many seats');
});

test('any seat proves its weights against one root', () => {
  const leaves = [...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s))));
  const root = merkleRoot(leaves);
  for (const s of [0, 1, 40, 78, 79]) assert.ok(verifyProof(root, leaves[s], s, merkleProof(leaves, s)), `seat ${s}`);
  const forged = leafHash(5, expertBlob(expertWeights(TOY, 6)));
  assert.ok(!verifyProof(root, forged, 5, merkleProof(leaves, 5)));
  assert.ok(!verifyProof(root, leaves[5], 6, merkleProof(leaves, 5)));
});
