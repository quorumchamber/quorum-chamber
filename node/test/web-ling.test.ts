// A real expert of Ling-3.3-flash in a browser tab: where it lies, what its eight-bit numbers mean, and what it answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GLM_EXPERT, packExpert, unpackMatrix } from '../src/glm/q4.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { E4M3, FIRST, HIDDEN, INTER, LAYERS, PER, READ_BYTES, limitOf, open8, packLing, whereIs } = await site('ling.ts');
const { TrialSeat, madeUpInput, matrixBytes, runnable } = await site('trial.ts');
const { LING, LING_EXPERT_BYTES } = await site('fits.ts');
const { chairs, neurons } = await site('real.ts');

/** An expert's published bytes, made up: every code but the one that means "not a number", under scales a real file could have. */
const parts = [[INTER, HIDDEN], [INTER, HIDDEN], [HIDDEN, INTER]] as const;
const raw = new Uint8Array(READ_BYTES), view = new DataView(raw.buffer), starts: number[] = [];
for (let k = 0, at = 0, s = 7; k < 3; k++) {
  const [rows, cols] = parts[k];
  starts.push(at);
  for (const end = at + rows * cols; at < end; at++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const c = (s >>> 16) & 255; raw[at] = (c & 127) > 0x5f ? c & 0x9f : c; }
  for (const end = at + (rows / 128) * (cols / 128) * 4; at < end; at += 4) { s = (Math.imul(s, 1664525) + 1013904223) | 0; view.setFloat32(at, (1 + ((s >>> 16) & 255) / 256) * 2e-3, true); }
}

test('eight-bit numbers mean what the format says', () => {
  const says: [number, number][] = [[0x00, 0], [0x01, 2 ** -9], [0x07, 7 * 2 ** -9], [0x08, 2 ** -6], [0x38, 1], [0x3c, 1.5], [0x40, 2], [0x7e, 448], [0xb8, -1], [0xfe, -448]];
  for (const [code, v] of says) assert.equal(E4M3[code], v, code.toString(16));
  assert.ok(Number.isNaN(E4M3[0x7f]) && Number.isNaN(E4M3[0xff]));
  assert.equal(E4M3.filter((v: number) => Number.isNaN(v)).length, 2);
});

test('all 34,816 experts have a place, and none lies over another', () => {
  assert.equal(LAYERS * PER, LING.seats);
  // Three of them as the published header has them.
  assert.deepEqual(whereIs(10, 17), { file: 'model-00007-of-00053.safetensors', from: 8 + 529_666 + 3_288_088_320, to: 8 + 529_666 + 3_303_820_800 - 1 });
  assert.equal(READ_BYTES, 3_303_820_800 - 3_288_088_320);
  const by = new Map<string, number[]>();
  for (let l = FIRST; l < FIRST + LAYERS; l++) for (let e = 0; e < PER; e++) { const w = whereIs(l, e); assert.equal(w.to - w.from + 1, READ_BYTES); by.set(w.file, [...(by.get(w.file) ?? []), w.from]); }
  assert.equal([...by.values()].flat().length, 34_816);
  for (const at of by.values()) { at.sort((a, b) => a - b); at.forEach((a, i) => assert.ok(!i || a - at[i - 1] >= READ_BYTES)); }
  for (const [l, e] of [[3, 0], [72, 0], [10, 512], [10, -1], [10, 1.5]]) assert.throws(() => whereIs(l, e), /there is no expert/);
});

test('a matrix opens block by block, each under its own scale', () => {
  const codes = Uint8Array.from({ length: 256 * 384 }, () => 0x38), by = Float32Array.from({ length: 6 }, (_, i) => i + 1), m = open8(codes, by, 256, 384);
  for (const [r, c, want] of [[0, 0, 1], [0, 127, 1], [0, 128, 2], [127, 383, 3], [128, 0, 4], [255, 256, 6]]) assert.equal(m[r * 384 + c], want);
  assert.throws(() => open8(codes, by.subarray(1), 256, 384), /not laid out/);
});

test('it packs to the bytes the node would make of it, and answers like the weights themselves', () => {
  const full = parts.map(([rows, cols], k) => open8(raw.subarray(starts[k], starts[k] + rows * cols), new Float32Array(raw.slice(starts[k] + rows * cols, starts[k + 1] ?? READ_BYTES).buffer), rows, cols)), heard: number[] = [];
  const blob = packLing(raw, (k: number) => heard.push(k));
  assert.deepEqual(heard, [1, 2, 3]);
  assert.equal(blob.length, LING_EXPERT_BYTES);
  assert.ok(Buffer.from(blob).equals(Buffer.from(packExpert(full[0], full[1], full[2], { ...GLM_EXPERT, hidden: HIDDEN, inter: INTER }))));
  assert.throws(() => packLing(raw.subarray(1)), /an expert is/);

  const x: Float32Array = madeUpInput().subarray(0, HIDDEN), small = [0, 1, 2].reduce<Float32Array[]>((a, k) => { const [rows, cols] = parts[k], at = [0, matrixBytes(INTER, HIDDEN), 2 * matrixBytes(INTER, HIDDEN)][k]; a.push(unpackMatrix(blob.subarray(at, at + matrixBytes(rows, cols)), rows, cols)); return a; }, []);
  const times = (m: Float32Array, v: ArrayLike<number>, rows: number, cols: number) => Float64Array.from({ length: rows }, (_, r) => { let n = 0; for (let c = 0; c < cols; c++) n += m[r * cols + c] * v[c]; return n; });
  const by = (limit: number) => { const g = times(small[0], x, INTER, HIDDEN), u = times(small[1], x, INTER, HIDDEN); return times(small[2], g.map((v, i) => Math.min(limit, v / (1 + Math.exp(-v))) * Math.max(-limit, Math.min(limit, u[i]))), HIDDEN, INTER); };
  const near = (a: ArrayLike<number>, b: ArrayLike<number>) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; } return ab / Math.sqrt(aa * bb); };
  const loud = Math.max(...times(small[1], x, INTER, HIDDEN).map(Math.abs)), limit = loud / 3, [free, cut] = [by(Infinity), by(limit)];
  assert.ok(near(free, cut) < 0.99, 'the limit has to matter in this check');
  let first: Buffer | null = null;
  for (const k of runnable()) {
    const t = new TrialSeat(k, HIDDEN, INTER), h = t.hold(blob), a: Float32Array = t.answer(h, x), b: Float32Array = t.answer(h, x, limit);
    assert.ok(near(a, free) > 0.9999 && near(b, cut) > 0.9999, `${k}: ${near(a, free)} ${near(b, cut)}`);
    assert.ok(!first || first.equals(Buffer.from(a.buffer)), 'every kernel says the same');
    first ??= Buffer.from(a.buffer);
  }
  assert.deepEqual([limitOf(4), limitOf(63), limitOf(64), limitOf(71)], [Infinity, Infinity, 10, 10]);
});

test('its portrait has a chair for each of its 1,280 neurons', () => {
  const lit = neurons(packLing(raw), HIDDEN, INTER), at = chairs(INTER);
  assert.equal(lit.gate.length, INTER);
  assert.equal(at.length, INTER);
  assert.ok(at.every((c: { x: number; y: number }) => c.y > -1e-9 && Math.hypot(c.x, c.y) <= 1 + 1e-9));
});
