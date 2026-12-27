// The C kernel a holder's seats can run on: the same integers as plain JavaScript, the same answers as without it.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildSeatChip, sameSums } from '../src/glm/seat-chip.ts';
import { packExpert, SeatMemory } from '../src/glm/q4.ts';
import { encodeInput, GlmRuntime } from '../src/glm/runtime.ts';

const dir = mkdtempSync(join(tmpdir(), 'seat-chip-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const said: string[] = [], chip = buildSeatChip(dir, (l) => said.push(l)), fours = buildSeatChip(dir, (l) => said.push(l), ['-DNO_UNIT']);
let s = 5;
const draw = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
const some = (n: number, by: number) => Float32Array.from({ length: n }, () => ((draw(20001) - 10000) / 10000) * by);

test('the chip\'s kernel adds up the same integers, whatever the shape and however many vectors', (t) => {
  if (!chip) return t.skip(said[0]);
  for (const c of [chip, fours!]) {
    for (const blocks of [1, 2, 3, 32, 96, 97, 256]) for (const rows of [4, 8, 20]) for (const at of [1, 2, 3, 4, 5, 8, 9]) assert.ok(sameSums(c, { rows, cols: blocks * 64, t: at }, draw), `${rows}x${blocks * 64}, ${at} at once`);
    for (const [rows, cols] of [[64, 256], [128, 768], [192, 2048], [64, 6144], [64, 16384], [68, 256], [64, 320]]) for (const at of [1, 3]) assert.ok(sameSums(c, { rows, cols, t: at }, draw), `${rows}x${cols}, ${at} at once`);
  }
});

test('a seat answers with the same bytes, also in the place of one that left', (t) => {
  if (!chip) return t.skip(said[0]);
  // The second shape's rows don't come in fours, so part of it stays with WebAssembly.
  for (const shape of [{ hidden: 256, inter: 128 }, { hidden: 192, inter: 64 }, { hidden: 6144, inter: 64 }, { hidden: 512, inter: 256 }]) {
    const n = shape.hidden * shape.inter, blobs = [0, 1, 2].map(() => packExpert(some(n, 0.03), some(n, 0.03), some(n, 0.03), shape)), x = encodeInput(some(shape.hidden, 1));
    for (const kernel of [chip, fours]) {
    const [plain, mine]: GlmRuntime[] = [null, kernel].map((c) => { const rt = new GlmRuntime('x', shape, 2, c); blobs.forEach((b, i) => rt.sit(i, b)); return rt; });
    assert.deepEqual(mine.answer([0, 1, 2], x), plain.answer([0, 1, 2], x));
    for (const rt of [plain, mine]) { rt.leave(1); rt.sit(7, blobs[2]); }
    assert.deepEqual(mine.answer([7, 0], x), plain.answer([7, 0], x));
    }
  }
});

test('a kernel that adds up wrong is never used, and it takes nothing outside its memory', (t) => {
  if (!chip) return t.skip(said[0]);
  const why: string[] = [];
  assert.equal(buildSeatChip(dir, (l) => why.push(l), ['-DWRONG=1']), null);
  assert.match(why[0], /adds up differently/);
  const m = new Uint8Array(4096);
  assert.throws(() => chip.sums(m, 1, 0, 0, 4, 64, 0, 1, 4090), /can take/);
  assert.throws(() => chip.sums(m, 2, 0, 0, 4, 64, 0, 1, 1024), /doesn't lie/);
  assert.throws(() => chip.sums(m, 1, 0, 0, 4, 64, 1, 1, 1024), /doesn't lie/);
  assert.throws(() => chip.lay(m, 0, 0, 5, 64), /can take/);
  assert.throws(() => chip.lay(m, 0, 0, 4, 60), /can take/);
  assert.throws(() => chip.lay(m, -1, 0, 4, 64), /places and sizes/);
  assert.throws(() => chip.lay(new Float32Array(9) as unknown as Uint8Array, 0, 0, 4, 64), /view of memory/);
  assert.ok(new SeatMemory(1, { hidden: 64, inter: 64 }).runs);
});
