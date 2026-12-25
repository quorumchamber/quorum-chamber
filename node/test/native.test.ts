import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { buildNative, loadNative, sumsNative } from '../src/native.ts';
import { SeatMemory, hardest, hardestInputs, packMatrix, placeMatrix, sumsJs } from '../src/glm/q4.ts';
import { randomChamber } from './random-moe.ts';
import { ACT_MAX, Arena, matmul, quantBatch, quantMatrix } from '../src/real/arena.ts';

const dir = mkdtempSync(join(tmpdir(), 'kernel-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let s = 11;
const draw = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
/** Every way through native.c this chip has: on a server with the widest instructions, the narrower ones too. */
const ways = process.arch === 'x64' ? [[], ['-mno-avx512f']] : [[]];
const built = ways.map((more) => ({ more, file: buildNative(dir, () => {}, more) }));

test('the kernel compiled for this chip adds up the same integers, whatever the shape and however many vectors', (t) => {
  if (!built[0].file) return t.skip('no compiler here');
  const names = built.map(({ file }) => {
    const k = loadNative(file!), right = hardest('plain');
    assert.deepEqual(sumsNative(k, hardestInputs()), right, k.name);
    // 65 blocks and 130: one past where the wide kernels empty their 32-bit sums, and twice that.
    for (const blocks of [1, 2, 31, 32, 33, 64, 65, 130]) for (const t of [1, 2, 3, 4, 5, 7, 8]) {
      const rows = 1 + draw(4), cols = blocks * 64, most = draw(3) === 0;
      const w = Uint8Array.from({ length: (rows * cols) / 2 }, () => (most ? 0x77 : (1 + draw(15) + 7) % 16 | (1 + draw(15) + 7) % 16 << 4)), sc = Uint8Array.from({ length: (rows * cols) / 32 }, () => (most ? 255 : draw(256)));
      const q = Int16Array.from({ length: t * cols }, () => (most ? (draw(2) ? ACT_MAX : -ACT_MAX) : draw(2 * ACT_MAX + 1) - ACT_MAX));
      const mem = new SeatMemory(t, { hidden: cols, inter: rows }, 'plain'), at = mem.alloc(w.length), sAt = mem.alloc(sc.length);
      mem.u8(at, w.length).set(w); mem.u8(sAt, sc.length).set(sc);
      const want = sumsJs(mem, { w: at, s: sAt, unit: new Float32Array(rows), rows, cols }, { q, scale: new Float64Array(t), t, n: cols }, 0, t);
      assert.deepEqual(sumsNative(k, { rows, cols, t, w, s: sc, q }), want, `${k.name}: ${rows}x${cols}, ${t} at once`);
    }
    return k.name;
  });
  t.diagnostic(names.join(', '));
});

test('threads with the compiled kernel give the bytes of threads without it', async (t) => {
  if (!built[0].file) return t.skip('no compiler here');
  const rows = 96, cols = 256, w = Float32Array.from({ length: rows * cols }, () => (draw(20001) - 10000) / 10000), blob = packMatrix(w, rows, cols);
  const x = quantBatch(Array.from({ length: 5 }, () => Float64Array.from({ length: cols }, () => (draw(2001) - 1000) / 700)), cols), said: Float64Array[] = [];
  for (const file of [null, ...built.map((b) => b.file)]) {
    const on = await FloorThreads.open(3, cols, 0, file);
    try { said.push(on.place([blob, blob], rows, cols)(x)); } finally { await on.close(); }
  }
  for (const got of said.slice(1)) assert.deepEqual(got, said[0]);
});

test('8-bit weights too: one thread or three, rows split anywhere, and after the memory grew', async (t) => {
  if (!built[0].file) return t.skip('no compiler here');
  for (const { file } of built) for (const threads of [1, 3]) {
    const native = loadNative(file!), a = new Arena({ native, threads, minThreadWork: 1, scratchInBytes: 1 << 16, scratchOutBytes: 1 << 16 });
    try {
      for (const [rows, cols, n] of [[1, 16, 1], [5, 48, 2], [7, 112, 3], [3, 128, 4], [33, 144, 5], [64, 2048, 9]]) {
        const m = quantMatrix(a, Float32Array.from({ length: rows * cols }, () => (draw(20001) - 10000) / 10000), rows, cols);
        const x = quantBatch(Array.from({ length: n }, () => Float64Array.from({ length: cols }, () => (draw(2001) - 1000) / 700)), cols);
        assert.deepEqual(matmul(a, m, x), matmul(a, m, x, true), `${native.name}: ${rows}x${cols}, ${n} at once, ${threads} threads`);
        a.reserve(4 << 20);
      }
    } finally { await a.close(); }
  }
});

test('ten thousand small products one after the other, some threads always late: no row is done twice or left out', async (t) => {
  const file = built[0].file;
  for (const native of file ? [null, loadNative(file)] : [null]) {
    const a = new Arena({ native, threads: 4, minThreadWork: 1, scratchInBytes: 1 << 16, scratchOutBytes: 1 << 16 }), alone = new Arena({ scratchInBytes: 1 << 16, scratchOutBytes: 1 << 16 });
    try {
      const w = Float32Array.from({ length: 512 * 1024 }, () => (draw(20001) - 10000) / 10000), x = Array.from({ length: 6 }, (_, i) => quantBatch([Float64Array.from({ length: 1024 }, (_, k) => Math.sin(k * (i + 1)))], 1024));
      const shapes = [512, 3, 257, 1].map((rows) => [quantMatrix(a, w.subarray(0, rows * 1024), rows, 1024), quantMatrix(alone, w.subarray(0, rows * 1024), rows, 1024)] as const);
      const right = shapes.map(([, m]) => x.map((v) => Buffer.from(matmul(alone, m, v).buffer)));
      for (let i = 0; i < 10_000; i++) {
        const s = i % 4, k = i % 6, got = matmul(a, shapes[s][0], x[k]);
        if (!Buffer.from(got.buffer).equals(right[s][k])) assert.fail(`product ${i} on ${native?.name ?? 'wasm'}`);
        if (i % 1000 === 0) await new Promise((r) => setTimeout(r, 5)); // long enough for the threads to fall asleep
      }
    } finally { await a.close(); await alone.close(); }
  }
});

test('a chamber on compiled kernels, floor and seats, says what one on WebAssembly says', async (t) => {
  if (!built[0].file) return t.skip('no compiler here');
  const prints: string[][] = [];
  for (const file of [null, ...built.map((b) => b.file)]) {
    const room = await randomChamber({ threads: 3, native: file ? loadNative(file) : null });
    try { prints.push(room.floor.proof.map((p) => p.fingerprint)); } finally { await room.close(); }
  }
  assert.ok(prints[0].length > 1);
  for (const p of prints) assert.deepEqual(p, prints[0]);
});

test('without a compiler, or with a kernel that adds up wrong, there is no kernel and the reason is said', () => {
  const said: string[] = [], had = process.env.CC;
  process.env.CC = join(dir, 'no-such-compiler');
  try { assert.equal(buildNative(join(dir, 'other'), (l) => said.push(l)), null); } finally { if (had === undefined) delete process.env.CC; else process.env.CC = had; }
  if (built[0].file) assert.equal(buildNative(dir, (l) => said.push(l), ['-DWRONG=1']), null);
  assert.match(said[0], /^no kernel compiled for this chip \(.*ENOENT/);
  if (built[0].file) assert.match(said[1], /adds up differently/);
});
