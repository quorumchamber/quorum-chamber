// Where the time goes while the live chamber's floor reads a question, on made-up weights of OLMoE's own shape. Nothing is downloaded.
//   npx tsx devtools/prompt-bench.ts [threads, default 4] [--wasm] [tokens, default 512]
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNative, loadNative } from '../src/native.ts';
import { Arena, matmul, quantBatch, type QMatrix } from '../src/real/arena.ts';
import { pastOn, Rows } from '../src/real/past.ts';
import { forward, OLMOE as c, prefill, runExpert, Session, subBatch, type FloorW } from '../src/real/moe.ts';
import { encodeCall } from '../src/real/wire.ts';

const nums = process.argv.slice(2).filter((v) => /^\d+$/.test(v)).map(Number), threads = nums[0] ?? 4, tokens = nums[1] ?? 512, hk = c.heads * c.headDim;
const file = process.argv.includes('--wasm') ? null : buildNative(join(tmpdir(), 'chamber-bench'), console.log), native = file ? loadNative(file) : null;
pastOn(native);
const a = new Arena({ threads, native });
a.reserve(2 * c.vocab * c.hidden + c.layers * 4 * hk * c.hidden + (1 << 20));
let h = 1;
const made = (rows: number, cols: number): QMatrix => {
  const ptr = a.alloc(rows * cols), w = a.i8(ptr, rows * cols);
  for (let i = 0; i < w.length; i++) w[i] = ((h = Math.imul(h, 1103515245) + 12345) >>> 16) % 255 - 127;
  return { ptr, rows, cols, scale: new Float64Array(rows).fill(1 / (127 * Math.sqrt(cols))) };
};
const ones = (n: number) => new Float64Array(n).fill(1);
const f: FloorW = {
  c, embed: made(c.vocab, c.hidden), head: made(c.vocab, c.hidden), norm: ones(c.hidden),
  layers: Array.from({ length: c.layers }, () => ({
    inNorm: ones(c.hidden), postNorm: ones(c.hidden), q: made(hk, c.hidden), k: made(hk, c.hidden), v: made(hk, c.hidden), o: made(c.hidden, hk),
    qNorm: ones(hk), kNorm: ones(hk),
  })),
  routers: new Rows(Array.from({ length: c.layers }, () => Float64Array.from({ length: c.experts * c.hidden }, (_, i) => Math.fround(Math.sin(i) / 45))), c.experts, c.hidden),
  invFreq: Float64Array.from({ length: c.headDim / 2 }, (_, i) => 1 / Math.pow(c.theta, (2 * i) / c.headDim)),
};
console.log(`${cpus()[0]?.model}; node ${process.version}; ${threads} threads; ${native ? native.name : 'wasm'}`);
const time = async (run: () => unknown) => { const at = performance.now(); await run(); return performance.now() - at; };
const nothing = new Float32Array(c.hidden), CHUNK = 64, xs = quantBatch(Array.from({ length: CHUNK }, (_, k) => Float64Array.from({ length: c.hidden }, (_, i) => Math.cos(i * 1.7 + k))), c.hidden);

const s = new Session(c);
for (let i = 0; i < 3; i++) matmul(a, f.layers[i].q, xs);
let whole = 0, wire = 0;
while (s.pos < tokens) {
  const at = s.pos;
  wire = 0;
  const ms = await time(() => forward(a, f, s, Array.from({ length: CHUNK }, (_, i) => i + 5), async (l, x, jobs) => {
    // What the floor does to ask six machines, without the asking.
    const t0 = performance.now();
    for (let m = 0; m < 6; m++) { const own = jobs.filter((j) => j.seat % 6 === m), toks = [...new Set(own.map((j) => j.tok))].sort((p, q) => p - q), where = new Map(toks.map((t, i) => [t, i])); encodeCall(l, subBatch(x, toks), own.map((j) => ({ seat: j.seat, tok: where.get(j.tok)! }))); }
    wire += performance.now() - t0;
    return jobs.map(() => nothing);
  }));
  whole += ms;
  console.log(`tokens ${at}-${s.pos}: ${ms.toFixed(0)} ms, ${(ms / CHUNK).toFixed(1)} a token (packing the calls ${wire.toFixed(0)})`);
}
console.log(`${tokens} tokens: ${(whole / 1000).toFixed(2)} s on the floor`);

// The whole prompt, with six machines that each take their calls one after the other: 1 ms on the way, then 0.1 ms a call.
for (const [ms, chunk] of [[0.1, 64], [0.25, 64], [0.1, 32], [0.1, 128]]) {
  const free = new Float64Array(6), asked = async (_l: number, x: { t: number }, jobs: { seat: number }[]) => {
    const n = new Float64Array(6);
    for (const j of jobs) n[j.seat % 6]++;
    let end = 0;
    for (let m = 0; m < 6; m++) end = Math.max(end, free[m] = Math.max(free[m], performance.now()) + n[m] * ms);
    await new Promise((r) => setTimeout(r, end + 1 - performance.now()));
    return jobs.map(() => nothing);
  };
  const one = new Session(c), took = await time(() => prefill(a, f, one, Array.from({ length: tokens }, (_, i) => i % 5000), asked, chunk));
  console.log(`read ${tokens} tokens, ${chunk} to a chunk, seats at ${ms} ms a call: ${(took / 1000).toFixed(2)} s, the floor working ${(one.workMs / 1000).toFixed(2)}`);
}
// Writing: one pass with a word and the guesses that go along with it (src/ahead.ts), on the floor alone and with those six machines.
for (const ms of [0, 0.25]) {
  const free = new Float64Array(6), w = new Session(c), asked = async (_l: number, _x: { t: number }, jobs: { seat: number }[]) => {
    if (!ms) return jobs.map(() => nothing);
    const n = new Float64Array(6);
    for (const j of jobs) n[j.seat % 6]++;
    let end = 0;
    for (let m = 0; m < 6; m++) end = Math.max(end, free[m] = Math.max(free[m], performance.now()) + (n[m] && ms * (0.6 + 0.4 * n[m])));
    await new Promise((r) => setTimeout(r, end + 1 - performance.now()));
    return jobs.map(() => nothing);
  };
  await prefill(a, f, w, Array.from({ length: 200 }, (_, i) => i % 5000), asked);
  const said: string[] = [];
  let alone = 0;
  for (const n of [1, 2, 3, 4, 5, 7, 9]) {
    const all: number[] = [];
    for (let k = 0; k < 15; k++) { all.push(await time(() => forward(a, f, w, Array.from({ length: n }, (_, i) => i + 9), asked, true))); w.truncate(200); }
    const mid = all.sort((x, y) => x - y)[7];
    alone ||= mid;
    said.push(`${n}: ${mid.toFixed(1)} ms${n > 1 ? ` (+${(100 * (mid / alone - 1) / (n - 1)).toFixed(0)}% each)` : ''}`);
  }
  console.log(`a pass that writes, ${ms ? `seats at ${ms} ms a call` : 'the floor alone'}, words and guesses ${said.join(', ')}`);
}
const l0 = f.layers[0], q = Float64Array.from({ length: hk }, (_, i) => Math.sin(i)), qs = Float64Array.from({ length: CHUNK * hk }, (_, i) => Math.sin(i));
const four = await time(() => { for (let l = 0; l < c.layers; l++) for (const m of [f.layers[l].q, f.layers[l].k, f.layers[l].v, f.layers[l].o]) matmul(a, m, xs); });
const look = await time(() => { for (let l = 0; l < c.layers; l++) s.past.attendAll(l, qs, tokens - CHUNK + 1, 1 / Math.sqrt(c.headDim), a.job); });
const gate = await time(() => { for (let l = 0; l < c.layers; l++) for (let i = 0; i < CHUNK; i++) f.routers.times(l, q); });
const pack = await time(() => { for (let l = 0; l < c.layers * 2; l++) quantBatch(Array.from({ length: CHUNK }, () => q), c.hidden); });
console.log(`of the last ${CHUNK}: products ${four.toFixed(0)}, looking back ${look.toFixed(0)}, gates ${gate.toFixed(0)}, packing numbers ${pack.toFixed(0)} ms`);

const own = new Arena({ native });
own.reserve(3 * c.inter * c.hidden + (1 << 20));
const one = (rows: number, cols: number): QMatrix => { const ptr = own.alloc(rows * cols); own.i8(ptr, rows * cols).set(a.i8(l0.q.ptr, rows * cols)); return { ptr, rows, cols, scale: new Float64Array(rows).fill(1 / (127 * Math.sqrt(cols))) }; };
const e = { seat: 0, gate: one(c.inter, c.hidden), up: one(c.inter, c.hidden), down: one(c.hidden, c.inter) };
for (const t of [1, 4, 8, 16]) { const part = subBatch(xs, Array.from({ length: t }, (_, i) => i)); for (let i = 0; i < 20; i++) runExpert(own, c, e, part); const ms = await time(() => { for (let i = 0; i < 40; i++) runExpert(own, c, e, part); }); console.log(`a seat's answer to ${t} tokens at once: ${(ms / 40 / t).toFixed(3)} ms each, one thread`); }
await a.close();
