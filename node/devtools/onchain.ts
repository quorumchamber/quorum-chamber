// One GLM-5.2 expert call inside a Solana program, on a validator of our own (127.0.0.1): the seat's 20 MB as it is packed,
// the call in real transactions, and the answer compared with the kernel a seat runs. Weights are made up, the size is real.
//   (cd onchain && cargo-build-sbf --arch v2) && cd node && npx tsx devtools/onchain.ts [--row] [--out run.json]
// --row only says what one row costs; --out writes down what every transaction used.
import { writeFileSync } from 'node:fs';
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { GLM_EXPERT, SeatMemory, answer, matrixBytes, packExpert, seatExpert, sumsJs } from '../src/glm/q4.ts';
import { quantBatch } from '../src/real/arena.ts';
import { MOST, benchChain, spans } from './bench-chain.ts';

const { hidden, inter } = GLM_EXPERT;
const WORK = 40 + hidden * 2 + inter * 2 + 128 * 200 + inter * 8 * 3 + hidden * 8 + hidden * 4;

let state = 20261228;
const rnd = () => ((state = Math.imul(state ^ (state >>> 15), state | 1) ^ (state + Math.imul(state ^ (state >>> 7), state | 61))) >>> 0) / 2 ** 32;
const bell = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.05;
const weights = () => Float32Array.from({ length: hidden * inter }, bell);
const blob = packExpert(weights(), weights(), weights());
// Eight rows of gate as hard as they come: every weight 7 or -7 and every scale at the top. Their unit is small, so that silu can take them.
const HARD = 8, cells = (hidden * inter) / 2, signs = Int16Array.from({ length: hidden }, () => (rnd() < 0.5 ? -1 : 1));
for (let r = 0; r < HARD; r++) {
  for (let c = 0; c < hidden; c++) {
    const at = (r * hidden) / 2 + (c >> 6) * 32 + ((c >> 5) & 1) * 16 + (c & 15), w = [7, -7, 7 * signs[c], -7 * signs[c], rnd() < 0.5 ? 7 : -7, c & 1 ? 7 : -7, c & 64 ? 7 : -7, 7 * signs[c ^ 1]][r] & 15;
    blob[at] = c & 16 ? (blob[at] & 15) | (w << 4) : (blob[at] & 240) | w;
  }
  blob.fill(255, cells + r * 192, cells + (r + 1) * 192);
  blob.writeFloatLE(1e-12, cells + inter * 192 + r * 4);
}
const x = quantBatch([Float64Array.from({ length: hidden }, () => bell() * 20)], hidden);
const mem = new SeatMemory(1), seat = seatExpert(mem, blob), t0 = performance.now(), right = answer(mem, seat, x), here1 = performance.now() - t0;
console.log(`a seat of ${blob.length.toLocaleString('en-US')} bytes, answered here in ${here1.toFixed(2)} ms`);

const work = Keypair.generate(), one = matrixBytes(inter, hidden);
const chain = await benchChain([blob.subarray(0, one), blob.subarray(one, 2 * one), blob.subarray(2 * one)]);
const { conn, payer, program, held, send, cost } = chain;

const ix = (tag: number, from: number, count: number, reads: number[] = [], more: Uint8Array = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head[0] = tag;
  head.writeUInt16LE(from, 1);
  head.writeUInt16LE(count, 3);
  return new TransactionInstruction({
    programId: program, data: Buffer.concat([head, more]),
    keys: [{ pubkey: work.publicKey, isSigner: false, isWritable: true }, ...reads.map((i) => ({ pubkey: held[i], isSigner: false, isWritable: false }))],
  });
};

await send([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: work.publicKey, lamports: 100 * LAMPORTS_PER_SOL, space: WORK, programId: program })], [payer, work]);
chain.forget();
const question = (scale: number, q: Int16Array) => {
  const b = Buffer.alloc(40 + hidden * 2);
  b.writeDoubleLE(scale, 0);
  Buffer.from(q.buffer).copy(b, 40);
  return spans(b.length, 960).map(([at, n]) => ix(0, at, n, [], b.subarray(at, at + n)));
};
const steps: [string, number][] = [];
const step = async (name: string, ixs: TransactionInstruction[]) => { steps.push([`${name} (${ixs.length})`, await send(ixs)]); };
await step('the question arrives', question(x.scale[0], x.q));
await step('folded', [ix(1, 0, 0)]);

/** The most rows one transaction can take, from what one and three cost. */
const fits = async (tag: number, reads: number[], all: number) => {
  const [a, b] = [await cost(ix(tag, 0, 1, reads)), await cost(ix(tag, 0, 3, reads))], each = (b - a) / 2;
  return { each, most: Math.min(all, Math.floor((MOST * 0.99 - a) / each)) };
};
const wide = await fits(2, [0], inter);
console.log(`one row of ${hidden.toLocaleString('en-US')} weights: ${wide.each.toLocaleString('en-US')} compute units, ${(wide.each / hidden).toFixed(3)} a weight, ${wide.most} rows a transaction`);
if (!process.argv.includes('--row')) {
  const began = performance.now();
  await step('gate', spans(inter, wide.most).map(([r, n]) => ix(2, r, n, [0])));
  await step('up', spans(inter, wide.most).map(([r, n]) => ix(3, r, n, [1])));
  // Each piece of the middle keeps the largest number so far, so they go one after another.
  let mid = 0;
  const some = 128;
  for (const [r, n] of spans(inter, some)) mid += await send([ix(4, r, n, [0, 1])]);
  steps.push([`silu(gate) x up (${inter / some})`, mid]);
  await step('back to whole numbers', spans(inter, 1024).map(([r, n]) => ix(5, r, n)));
  await step('folded again', [ix(6, 0, 0)]);
  const tall = await fits(7, [2], hidden);
  await step('down', spans(hidden, tall.most).map(([r, n]) => ix(7, r, n, [2])));
  await step('the answer', spans(hidden, 1024).map(([r, n]) => ix(8, r, n, [2])));
  const secs = (performance.now() - began) / 1000;
  const out = process.argv.indexOf('--out');
  if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ at: new Date().toISOString().slice(0, 10), units: chain.used(), steps: steps.map(([name, cu]) => ({ name: name.replace(/ \(\d+\)$/, ''), units: cu, sent: Number(name.match(/\((\d+)\)$/)![1]) })), each: chain.each }));
  const kept = (await conn.getAccountInfo(work.publicKey))!.data.subarray(WORK - hidden * 4), said = Buffer.from(right.buffer, right.byteOffset, right.byteLength);
  steps.forEach(([name, cu]) => console.log(`  ${name.padEnd(28)} ${cu.toLocaleString('en-US').padStart(12)}`));
  console.log(`  ${'all'.padEnd(28)} ${chain.used().toLocaleString('en-US').padStart(12)} compute units in ${chain.each.length} transactions, ${secs.toFixed(1)} s, ${new Set(chain.slots).size} blocks`);
  console.log(`${kept.equals(said) ? 'the same' : 'NOT the same'} ${said.length.toLocaleString('en-US')} bytes as a seat's kernel gives`);
  console.log(`600 calls a word: ${(chain.used() * 600 / 1e9).toFixed(1)} billion compute units, ${(chain.used() * 600 / 250e6 / 60).toFixed(2)} minutes at 250 million a second`);
  process.exitCode = kept.equals(said) ? 0 : 1;
  // Inputs at the edge of what a block can add up in one register, just past it, and at the top of their range.
  const GATE = 40 + hidden * 2 + inter * 2 + 128 * 200;
  for (const [top, how] of [[936, 1], [937, 2], [2047, 2]] as const) {
    const q = Int16Array.from(signs, (s) => s * top);
    await send(question(1, q));
    await send([ix(1, 0, 0)]);
    const cu = await send([ix(2, 0, HARD, [0])]), data = (await conn.getAccountInfo(work.publicKey))!.data;
    const want = sumsJs(mem, seat.gate, { q, scale: Float64Array.of(1), t: 1, n: hidden }, 0, 1);
    const same = Array.from({ length: HARD }, (_, r) => Number(data.readBigInt64LE(GATE + r * 8)) === want[r]).every(Boolean), way = Number(data.readBigUInt64LE(24));
    console.log(`every input ${top}, every weight 7: ${same ? 'exact' : 'WRONG'}, ${way === 1 ? 'folded' : 'one by one'}, ${Math.round(cu / HARD).toLocaleString('en-US')} compute units a row`);
    if (!same || way !== how) process.exitCode = 1;
  }
}
process.exit(process.exitCode);
