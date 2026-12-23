import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fenced, together } from '../../web/src/lib/answer.ts';

/** The live demo's own answer to a code edit, and the trip every word came back on. */
const said = JSON.parse(readFileSync(new URL('./fixtures/early-answer.json', import.meta.url), 'utf8')) as { done: { tokens: number; passes: number }; words: [string, [number, number]][] };

test('code in an answer is told apart from its fences and from the talk around it', () => {
  assert.deepEqual(fenced(['Sure', '.\n', '```', 'js', '\n', 'let a', ' = 1;', '\n', '```', '\n', 'Done']), [null, null, 'fence', 'fence', 'fence', 'code', 'code', 'code', 'fence', 'fence', null]);
  // Fences cut into pieces, one still open while the answer is being written, and none at all.
  assert.deepEqual(fenced(['``', '`py', '\n', 'x', ' = 2']), ['fence', 'fence', 'fence', 'code', 'code']);
  assert.deepEqual(fenced(['a', ' `b`', ' c']), [null, null, null]);
  const kinds = fenced(said.words.map(([t]) => t));
  assert.equal(said.words.filter((_, i) => kinds[i] === 'code').map(([t]) => t).join('').trimStart().slice(0, 32), '// This function calculates the ');
});

test('words of one trip share its number, and a word that came alone has none', () => {
  const p = (pass?: [number, number]) => ({ pass });
  assert.deepEqual(together([p([0, 1]), p([0, 3]), p([1, 3]), p([2, 3]), p([0, 2]), p([1, 2]), p()]), [null, 0, 0, 0, 1, 1, null]);
  const real = together(said.words.map(([, pass]) => ({ pass }))), shared = new Set(real.filter((t) => t !== null)).size, alone = real.filter((t) => t === null).length;
  assert.ok(shared > 0);
  assert.ok(Math.abs(shared + alone - said.done.passes) <= 1, `${shared} shared trips and ${alone} words alone against ${said.done.passes} trips`);
});
