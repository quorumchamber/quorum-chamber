import assert from 'node:assert/strict';
import { test } from 'node:test';

const lib = '../../web/src/lib/openModels';

test('every listed model is made of experts, and GLM-5.2 has the seats the program sells', async () => {
  const { ROOMS } = await import(lib);
  assert.equal(ROOMS.length, 31);
  for (const r of ROOMS) {
    assert.ok(r.rows > 0 && r.per > 1 && r.topK > 0 && r.topK < r.per, r.id);
    assert.equal(r.seats, r.rows * r.per);
  }
  const glm = ROOMS.find((r: { id: string }) => r.id === 'zai-org/GLM-5.2');
  assert.deepEqual([glm.rows, glm.per, glm.topK, glm.seats], [75, 256, 8, 19_200]);
});

test('names read the way people say them', async () => {
  const { plainName } = await import(lib);
  assert.equal(plainName('zai-org/GLM-5.3-Flash'), 'GLM-5.3 Flash');
  assert.equal(plainName('Qwen/Qwen3.8-2.4T-A95B'), 'Qwen3.8 2.4T');
  assert.equal(plainName('mistralai/NemoChonk-Flash-422B-A24B-Preview'), 'NemoChonk Flash 422B Preview');
  assert.equal(plainName('moonshotai/Kimi-K3'), 'Kimi K3');
});

test('shelves hold every room once, none overfull, with GLM-5.2 beside the widest', async () => {
  const { ROOMS, SHELF, shelve } = await import(lib);
  const rows = shelve(ROOMS) as { id: string; per: number }[][];
  assert.equal(new Set(rows.flat().map((r) => r.id)).size, ROOMS.length);
  assert.ok(ROOMS.every((r: { per: number }) => r.per <= SHELF));
  for (const row of rows) assert.ok(row.length <= 4 && row.reduce((n, r) => n + r.per, 0) <= SHELF);
  assert.ok(rows[0].some((r) => r.id === 'zai-org/GLM-5.2'));
});

test('a word wakes the right number of experts in every layer, the same ones each time', async () => {
  const { ROOMS, sampleWord } = await import(lib);
  for (const r of ROOMS) {
    const word = sampleWord(r) as number[][];
    assert.equal(word.length, r.rows);
    for (const layer of word) {
      assert.equal(new Set(layer).size, r.topK);
      assert.ok(layer.every((e) => e >= 0 && e < r.per));
    }
    assert.deepEqual(sampleWord(r), word);
  }
});

test('what fits agrees with the GLM-5.2 page, grows with memory and never says whole before the shared part fits', async () => {
  const { ROOMS, roomFits } = await import(lib);
  const { fits, MEMORY, percent } = await import(new URL('../../web/src/lib/fits.ts', import.meta.url).href);
  const glm = ROOMS.find((r: { id: string }) => r.id === 'zai-org/GLM-5.2');
  for (const gb of MEMORY) {
    const a = roomFits(glm, gb), b = fits(gb);
    assert.ok(percent(a.share) === percent(b.share) && a.alone === b.alone && a.computers === b.computers, `${gb} GB`);
  }
  for (const r of ROOMS) {
    assert.ok(r.params > 1e11, r.id);
    let was = 0;
    for (const gb of MEMORY) {
      const f = roomFits(r, gb);
      assert.ok(f.share >= was && f.share <= 1 && f.alone === (f.computers === 1) && (f.alone || f.share < 1), `${r.id} on ${gb} GB`);
      was = f.share;
    }
  }
});
