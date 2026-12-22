import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { encodeVoucher, signVoucher, usageHash } from '../src/chain/voucher.ts';
import { leafHash, merkleProof, merkleRoot } from '../src/model/merkle.ts';
import { Seat } from '../src/seat/server.ts';
import { SeatMemory, answer, packExpert, seatExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput, encodeOutput, vectorBytes } from '../src/glm/runtime.ts';
import { quantBatch } from '../src/real/arena.ts';

const SHAPE = { hidden: 256, inter: 128 }, SEATS = 5;
const wave = (n: number, k: number, s = 0.05) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898 + k * 78.233) * s * (1 + (i % 7)));
const n = SHAPE.hidden * SHAPE.inter;
const blobs = Array.from({ length: SEATS }, (_, s) => new Uint8Array(packExpert(wave(n, s), wave(n, s + 10), wave(n, s + 20), SHAPE)));
const leaves = blobs.map((b, s) => leafHash(s, b)), root = merkleRoot(leaves);
const fetchSeat = async (s: number) => ({ bytes: blobs[s], proof: merkleProof(leaves, s) });
const load = (seats: number[], fetch = fetchSeat) => GlmRuntime.load({ name: 'GLM-5.2', root, seats, fetch, shape: SHAPE, perBlock: 2 });

async function serve(creditMicro: bigint) {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, node = Keypair.generate().publicKey;
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  const seat = new Seat({ runtime: await load([0, 2, 3]), node, chain, pricePerMCalls: 1_000_000n, creditMicro, store: join(mkdtempSync(join(tmpdir(), 'quorum-glm-')), 's.json') });
  const url = await seat.listen();
  const call = (seats: string, body: Uint8Array, more: Record<string, string> = {}) => fetch(`${url}/v1/call`, { method: 'POST', body: Buffer.from(body), headers: { 'content-type': 'application/octet-stream', 'x-quorum-tab': tab.toBase58(), 'x-quorum-seats': seats, ...more } });
  const pay = (calls: bigint, micro: bigint) => encodeVoucher(signVoucher(signer(session.secretKey), tab, node, micro, usageHash(tab, node, calls)));
  return { seat, call, pay };
}

test('a full GLM-5.2 vector is 12,292 bytes each way', () => assert.equal(vectorBytes(), 12_292));

test('a call over HTTP gives the bits the kernel gives, for every seat asked', async () => {
  const { seat, call } = await serve(1_000n);
  try {
    const xs = wave(SHAPE.hidden, 99, 2), sent = encodeInput(xs), res = await call('3,0', sent);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-quorum-calls'), '2');
    const got = new Uint8Array(await res.arrayBuffer()), one = vectorBytes(SHAPE.hidden);
    assert.equal(got.length, 2 * one);
    const x = quantBatch([xs], SHAPE.hidden); x.scale[0] = Math.fround(x.scale[0]);
    for (const [i, s] of [3, 0].entries()) {
      const mem = new SeatMemory(1, SHAPE), want = answer(mem, seatExpert(mem, blobs[s]), x, true);
      assert.deepEqual(Buffer.from(got.subarray(i * one, (i + 1) * one)), Buffer.from(encodeOutput(want)));
      const back = decodeOutput(got.slice(i * one, (i + 1) * one), SHAPE.hidden), top = Math.max(...want.map(Math.abs));
      assert.ok(back.every((v, j) => Math.abs(v - want[j]) <= top / 32767));
    }
  } finally { await seat.close(); }
});

test('the seat stops at its credit and starts again on a signed tally', async () => {
  const { seat, call, pay } = await serve(3n), x = encodeInput(wave(SHAPE.hidden, 5, 1));
  try {
    assert.equal((await call('0,2,3', x)).status, 200);
    assert.equal((await call('0', x)).status, 402);
    const res = await call('0', x, { 'x-quorum-voucher': pay(3n, 3n) });
    assert.equal(res.status, 200);
    assert.deepEqual([res.headers.get('x-quorum-owed'), res.headers.get('x-quorum-paid')], ['4', '3']);
  } finally { await seat.close(); }
});

test('a malformed vector or an empty seat is refused and never charged', async () => {
  const { seat, call } = await serve(1_000n), x = encodeInput(wave(SHAPE.hidden, 5, 1));
  try {
    assert.equal((await call('0', x.slice(0, 100))).status, 400);
    const wide = x.slice(); new DataView(wide.buffer).setInt16(4, 2048, true);
    assert.equal((await call('0', wide)).status, 400, 'more than 12 bits could overflow the kernel');
    const nan = x.slice(); new DataView(nan.buffer).setFloat32(0, NaN, true);
    assert.equal((await call('0', nan)).status, 400);
    assert.equal((await call('1', x)).status, 409);
    assert.equal((await call('', x)).status, 409);
    assert.equal(seat.served, 0);
    assert.equal((await call('0', x)).headers.get('x-quorum-calls'), '1');
  } finally { await seat.close(); }
});

test('weights that do not match the root are never seated', async () => {
  const forged = blobs[2].slice(); forged[40] ^= 1;
  await assert.rejects(load([0, 2], async (s) => ({ bytes: s === 2 ? forged : blobs[s], proof: merkleProof(leaves, s) })), /seat 2: the weights do not match/);
  await assert.rejects(load([1], async () => ({ bytes: blobs[2], proof: merkleProof(leaves, 2) })), /seat 1/, 'a real expert under another seat number');
});
