import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { cut, seatAt } from '../../web/src/lib/moeAt.ts';
import { moeSeats } from '../src/real/holder.ts';
import { OLMOE, expertTensors } from '../src/real/moe.ts';
import type { TensorSource } from '../src/real/source.ts';

test('every seat of the live demo is where the model’s own files have it', () => {
  // The hash of file and first byte of all of them, from the three files' own tables of contents at the revision in moe.ts, read on 2026-12-26.
  const all = Array.from({ length: 1024 }, (_, s) => { const at = seatAt(s); return at ? `${Number(at.file.slice(6, 11)) - 1}:${at.from}` : '-'; });
  assert.equal(createHash('sha256').update(all.join(' ')).digest('hex'), '593b491f9ed7d493b19cb213a1eebdc0d54efee7c3450752d1e25f1878d6e1fc');
  assert.deepEqual(all.flatMap((a, s) => (a === '-' ? [s] : [])), [364, 745]);
  assert.equal(seatAt(926)!.to - seatAt(926)!.from + 1, 12_582_912);
});

test('a machine knows where its seat is as well as a tab does, and asks for it once', async () => {
  const file = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(file('../src/real/moeAt.ts'), file('../../web/src/lib/moeAt.ts'));
  const asked: unknown[] = [], source = { label: 'fake', bytes: async (...a: [string, number, number]) => { asked.push(a); return new Uint8Array(a[2] - a[1]); }, read: async (name: string) => { asked.push(name); return new Uint8Array(4_194_304); } } as unknown as TensorSource;
  const at = seatAt(402)!, raw = await moeSeats(source, OLMOE).read(402);
  assert.deepEqual(asked, [[at.file, at.from, at.to + 1]]);
  assert.deepEqual(raw.map((b) => b.length), [4_194_304, 4_194_304, 4_194_304]);
  asked.length = 0;
  await moeSeats(source, OLMOE).read(364);
  const t = expertTensors(OLMOE, 364);
  assert.deepEqual(asked, [t.gate, t.up, t.down], 'one of the two that stand in two files is looked up');
});

test('down, gate, up in the file, and gate, up, down for the seat', () => {
  const n = 4_194_304, b = new Uint8Array(3 * n);
  b.fill(1, 0, n); b.fill(2, n, 2 * n); b.fill(3, 2 * n);
  assert.deepEqual(cut(b).map((m) => [m[0], m[n - 1], m.length]), [[2, 2, n], [3, 3, n], [1, 1, n]]);
});
