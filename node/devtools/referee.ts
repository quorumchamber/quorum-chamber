// Two computers answer the same GLM-5.2 expert call and one of them is wrong. A Solana program says which, by doing one row.
// On a validator of our own, with made-up weights at the real size.
//   (cd onchain && cargo-build-sbf --arch v2) && cd node && npx tsx devtools/referee.ts [--out disputes.json]
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Keypair, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { BLOCK, GLM_EXPERT, SeatMemory, matmulQ4, matrixBytes, packExpert, seatExpert } from '../src/glm/q4.ts';
import { silu } from '../src/model/exp.ts';
import { merkleTree, verifyProof } from '../src/model/merkle.ts';
import { quantBatch, type QBatch } from '../src/real/arena.ts';
import { PIECE, benchChain, spans } from './bench-chain.ts';

const { hidden, inter } = GLM_EXPERT, SEATS = 19_200, SEAT = 7_231, DISPUTE = 88 + 2 * 128 + 21_504, LEAF = 64;
const sha = (...parts: Uint8Array[]) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const bytes = (a: Float64Array | Float32Array | Int16Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

let state = 20261228;
const rnd = () => ((state = Math.imul(state ^ (state >>> 15), state | 1) ^ (state + Math.imul(state ^ (state >>> 7), state | 61))) >>> 0) / 2 ** 32;
const bell = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.05;
const weights = () => Float32Array.from({ length: hidden * inter }, bell);
const blob = packExpert(weights(), weights(), weights());

/** The model's row fingerprint: every row of every seat. A row is its weights, its scales and its unit, wherever they lie in the seat. */
const matrices = [[inter, hidden, 0], [inter, hidden, matrixBytes(inter, hidden)], [hidden, inter, 2 * matrixBytes(inter, hidden)]] as const;
const rowOf = (seat: Buffer, m: number, r: number) => {
  const [rows, cols, at] = matrices[m], cells = (rows * cols) / 2, scales = (cols / BLOCK) * 2, s = at + cells + r * scales, u = at + cells + rows * scales + r * 4;
  return Buffer.concat([seat.subarray(at + (r * cols) / 2, at + ((r + 1) * cols) / 2), seat.subarray(s, s + scales), seat.subarray(u, u + 4)]);
};
const t0 = performance.now();
const rows = merkleTree(matrices.flatMap(([n], m) => Array.from({ length: n }, (_, r) => sha(Buffer.from('quorum/row/1'), u32(SEAT), Buffer.of(m), u16(r), rowOf(blob, m, r)))));
// The other 19,199 seats are only fingerprints here.
const model = merkleTree(Array.from({ length: SEATS }, (_, s) => (s === SEAT ? rows.root : sha(Buffer.from('another seat'), u32(s)))));
console.log(`fingerprints of the seat's ${2 * inter + hidden} rows in ${(performance.now() - t0).toFixed(0)} ms`);
const rowProof = (m: number, r: number) => Buffer.concat([...rows.proof(m * inter + r), ...model.proof(SEAT)]);

/** What a machine did with a call, and the three fingerprints it signs. */
const list = (b: Buffer) => merkleTree(spans(b.length, LEAF).map(([at, n], i) => sha(Buffer.of(0), u32(i), b.subarray(at, at + n))));
type Run = { mixed: Buffer; mid: Buffer; out: Buffer };
function work(seat: Buffer, x: QBatch, round?: (q: Int16Array, mixed: Float64Array, scale: number) => void): Run {
  const on = new SeatMemory(1), it = seatExpert(on, seat);
  const g = matmulQ4(on, it.gate, x), u = matmulQ4(on, it.up, x), mixed = Float64Array.from({ length: inter }, (_, i) => silu(g[i]) * u[i]), mid = quantBatch([mixed], inter);
  round?.(mid.q, mixed, mid.scale[0]);
  const head = Buffer.alloc(LEAF);
  head.writeDoubleLE(mid.scale[0]);
  return { mixed: bytes(mixed), mid: Buffer.concat([head, bytes(mid.q)]), out: bytes(Float32Array.from(matmulQ4(on, it.down, mid))) };
}
const signs = (r: Run) => [r.mixed, r.mid, r.out].map(list);

/** The step two runs part at, and the first place where they differ there. */
function parted(a: Run, b: Run): { step: number; at: number } | null {
  const first = (p: Buffer, q: Buffer, size: number) => { for (let i = 0; i < p.length; i += size) if (!p.subarray(i, i + size).equals(q.subarray(i, i + size))) return i / size; return -1; };
  const mixed = first(a.mixed, b.mixed, 8);
  if (mixed >= 0) return { step: 1, at: mixed };
  const mid = a.mid.subarray(0, 8).equals(b.mid.subarray(0, 8)) ? first(a.mid.subarray(LEAF), b.mid.subarray(LEAF), 2) + 1 : 0;
  if (mid > 0 || !a.mid.equals(b.mid)) return { step: 2, at: mid };
  const out = first(a.out, b.out, 4);
  return out < 0 ? null : { step: 3, at: out };
}
/** Everything the program needs to do that one row itself. */
function evidence(asked: Buffer, a: Run, b: Run, { step, at }: { step: number; at: number }): Buffer {
  const open = (list1: Buffer, page: number) => Buffer.concat([list1.subarray(page * LEAF, (page + 1) * LEAF), ...list(list1).proof(page)]);
  const row = (m: number, r: number) => Buffer.concat([rowOf(blob, m, r), rowProof(m, r)]);
  if (step === 1) return Buffer.concat([asked, open(a.mixed, at >> 3), open(b.mixed, at >> 3), row(0, at), row(1, at)]);
  if (step === 2) return Buffer.concat([a.mixed, ...[a, b].map((r) => open(r.mid, at === 0 ? 0 : 1 + ((at - 1) >> 5)))]);
  return Buffer.concat([a.mid, open(a.out, at >> 4), open(b.out, at >> 4), row(2, at)]);
}

const x = quantBatch([Float64Array.from({ length: hidden }, () => bell() * 20)], hidden), asked = Buffer.concat([bytes(x.scale), bytes(x.q)]);
const honest = work(blob, x);
/** Fewer bits, less memory: the cheap way to pretend to hold a seat. */
const fewer = (keep: (v: number) => number) => {
  const b = Buffer.from(blob);
  for (const [n, cols, at] of matrices) for (let i = at; i < at + (n * cols) / 2; i++) {
    const [lo, hi] = [b[i] & 15, b[i] >> 4].map((v) => keep(v > 7 ? v - 16 : v) & 15);
    b[i] = lo | (hi << 4);
  }
  return work(b, x);
};
const two = fewer((v) => (v < 0 ? -1 : 1) * (Math.abs(v) >= 4 ? 6 : 2)), three = fewer((v) => 2 * Math.trunc(v / 2));
const careless = work(blob, x, (q, mixed, scale) => mixed.forEach((v, i) => { q[i] = Math.trunc(v / scale); }));
const nudged: Run = { ...honest, out: Buffer.from(honest.out) };
nudged.out.writeFloatLE(nudged.out.readFloatLE(4_321 * 4) * 1.0000002, 4_321 * 4);

const chain = await benchChain(), { conn, payer, program, send, attempt } = chain;
const VERDICTS = ['none', 'the first', 'the second', 'neither'];
const results: { lie: string; step: number; at: number; transactions: number; judge: number; all: number; verdict: number }[] = [];
let wrong = 0;
const check = (ok: boolean, what: string) => { console.log(`  ${ok ? 'ok' : 'WRONG'}  ${what}`); if (!ok) wrong++; };

async function dispute(lie: string, a: Run, b: Run, expect: number, tamper = false) {
  const at = Keypair.generate(), keys = [Keypair.generate(), Keypair.generate()], place = parted(a, b)!, proof = evidence(asked, a, b, place);
  const ix = (data: Uint8Array, signer?: Keypair) => new TransactionInstruction({ programId: program, data: Buffer.from(data), keys: [{ pubkey: at.publicKey, isSigner: false, isWritable: true }, ...(signer ? [{ pubkey: signer.publicKey, isSigner: true, isWritable: false }] : [])] });
  const claim = (side: number, r: Run) => ix(Buffer.concat([Buffer.of(21, side), ...signs(r).map((l) => l.root)]), keys[side]);
  const write = (b1: Buffer) => spans(b1.length, PIECE).map(([o, n]) => ix(Buffer.concat([Buffer.of(22), u16(o), b1.subarray(o, o + n)])));
  const judge = ix(Buffer.concat([Buffer.of(23, place.step), u16(place.at)]));
  chain.forget();
  await send([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: at.publicKey, lamports: await conn.getMinimumBalanceForRentExemption(DISPUTE), space: DISPUTE, programId: program })], [at]);
  await send([ix(Buffer.concat([Buffer.of(20), model.root, u32(SEAT), sha(asked)]))]);
  await Promise.all([send([claim(0, a)], [keys[0]]), send([claim(1, b)], [keys[1]])]);
  if (tamper) {
    // One bit off anywhere in what is handed over, and there is no verdict.
    const refused: number[] = [];
    const sizes = place.step === 1 ? { question: 100, 'an opened answer': asked.length + 5, 'its proof': asked.length + 70, 'a weight': asked.length + 640 + 9, 'the proof of a row': asked.length + 640 + 3_268 + 40 }
      : place.step === 2 ? { 'the middle': 4_000, 'an opened number': a.mixed.length + 3 } : { 'the middle': 900, 'a weight': a.mid.length + 2 * (64 + 288) + 7 };
    for (const [what, where] of Object.entries(sizes)) {
      const bad = Buffer.from(proof);
      bad[where] ^= 1;
      await send(write(bad));
      const { error } = await attempt(judge);
      refused.push(error ?? 0);
      check(error !== null && error >= 40, `one bit of ${what} changed: ${error === null ? 'a verdict' : `refused (${error})`}`);
    }
    await send(write(proof));
    const other = await attempt(ix(Buffer.concat([Buffer.of(23, place.step), u16(place.at + 1)])));
    check(other.error !== null, `the next row's number with this row's evidence: refused (${other.error})`);
    const elsewhere = await attempt(ix(Buffer.concat([Buffer.of(23, place.step === 3 ? 1 : 3), u16(place.at)])));
    check(elsewhere.error !== null, `a step they didn't part at: refused (${elsewhere.error})`);
    chain.forget();
  } else await send(write(proof));
  const used = await send([judge]), verdict = Number((await conn.getAccountInfo(at.publicKey))!.data.readBigUInt64LE(8));
  check(verdict === expect, `${lie}: parted at ${['', 'the middle', 'the rounding', 'the answer'][place.step]}, number ${place.at}. ${proof.length.toLocaleString('en-US')} bytes of evidence, ${used.toLocaleString('en-US')} compute units to judge. Right: ${VERDICTS[verdict]}`);
  if (tamper) check((await attempt(judge)).error === 33, 'a second verdict: refused');
  else results.push({ lie, ...place, transactions: chain.each.length, judge: used, all: chain.used(), verdict });
}

if (!verifyProof(rows.root, sha(Buffer.from('quorum/row/1'), u32(SEAT), Buffer.of(2), u16(5), rowOf(blob, 2, 5)), 2 * inter + 5, rows.proof(2 * inter + 5))) throw new Error('row proof');
await dispute('2-bit weights to save memory', honest, two, 1);
await dispute('the same, told the other way round', two, honest, 2);
await dispute('rounding down instead of to the nearest', careless, honest, 2);
await dispute('one number of 6,144 nudged in its last digits', honest, nudged, 1);
await dispute('two machines, both short of bits', two, three, 3);
for (const [lie, b] of [['2-bit weights', two], ['rounding', careless], ['one number', nudged]] as const) await dispute(lie, honest, b, 1, true);
console.log(wrong ? `${wrong} WRONG` : 'every verdict right');
const out = process.argv.indexOf('--out');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ at: new Date().toISOString().slice(0, 10), results }, null, 1) + '\n');
process.exit(wrong ? 1 : 0);
