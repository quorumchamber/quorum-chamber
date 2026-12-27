// The small list the /repo/ page counts with, held to what the published library makes of the same texts, and what of a folder is counted.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

const lib = new URL('../../web/src/lib/', import.meta.url), { Words } = await import(new URL('words.ts', lib).href) as typeof import('../../web/src/lib/words.ts');
const { CALLS, EACH, WHOLE, filled, guessed, isText, leftOut, parts, repoOf, round, some, spelled, verdict } = await import(new URL('repo.ts', lib).href) as typeof import('../../web/src/lib/repo.ts');
const packed = gunzipSync(readFileSync(new URL('../../web/public/glm.words', import.meta.url))), w = new Words(packed);
const cuts = JSON.parse(readFileSync(new URL('fixtures/glm-words.json', import.meta.url), 'utf8')) as { text: string; ids: number[] }[];

test('GLM’s 154,820 pieces, and every token the published library makes', () => {
  assert.equal(w.size, 154_820);
  assert.equal(createHash('sha256').update(packed).digest('hex').length, 64);
  for (const { text, ids } of cuts) { assert.deepEqual(w.cut(text), ids, JSON.stringify(text.slice(0, 40))); assert.equal(w.count(text), ids.length); assert.equal(w.shown(text).join(''), text); assert.equal(w.shown(text).length, ids.length); }
});

test('a wall of signs or letters is counted in no time', () => {
  const t = performance.now(); for (const s of ['=', 'ab', '-*', 'é', ' .']) assert.ok(w.count(s.repeat(200_000)) > 0);
  assert.ok(performance.now() - t < 20_000);
});

test('what of a folder is read', () => {
  for (const f of ['src/a.ts', 'README', 'Makefile', 'a/b.svg', 'x.lock', 'package.json']) assert.equal(leftOut(f, 10), null, f);
  assert.equal(leftOut('a/package-lock.json', 10), 'lock'); assert.equal(leftOut('Cargo.lock', 10), 'lock');
  for (const f of ['a.PNG', 'lib/x.min.js', 'a.tar.gz', 'm.gguf']) assert.equal(leftOut(f, 10), 'other', f);
  assert.equal(leftOut('empty.txt', 0), 'other'); assert.equal(leftOut('data.csv', 5_000_000), 'large');
  assert.ok(filled('node_modules') && filled('.git') && !filled('src'));
  assert.ok(isText(new TextEncoder().encode('int main')) && !isText(Uint8Array.of(1, 0, 2)));
});

test('a project’s name out of whatever was typed', () => {
  for (const t of ['id-Software/DOOM', 'https://github.com/id-Software/DOOM', 'github.com/id-Software/DOOM/', 'http://www.github.com/id-Software/DOOM/tree/master/ipx?x=1#L3', 'git@github.com:id-Software/DOOM.git', ' https://github.com/id-Software/DOOM.git ']) assert.equal(repoOf(t), 'id-Software/DOOM', t);
  for (const t of ['', 'DOOM', 'https://gitlab.com/a/b', 'a/..', '-a/b', 'a b/c', 'javascript:alert(1)/x', '<b>/x', 'https://github.com/']) assert.equal(repoOf(t), null, t);
});

test('the count by folder adds up and opens the one that holds it all', () => {
  const sum = (p: { tokens: number }[]) => p.reduce((n, x) => n + x.tokens, 0);
  assert.deepEqual(parts([['a/x', 50], ['b/y', 40], ['z', 10]]).map((p) => [p.name, p.tokens]), [['a', 50], ['b', 40], ['at the top', 10]]);
  const deep = parts([['src/a/1', 500], ['src/b/2', 400], ['src/3', 60], ['c', 5]]); assert.deepEqual(deep.map((p) => p.name), ['src/a', 'src/b', 'src', 'at the top']); assert.equal(sum(deep), 965);
  const many = parts(Array.from({ length: 30 }, (_, i) => [`d${i}/f`, 100 - i] as [string, number])); assert.equal(many.length, 8); assert.equal(many.at(-1)!.name, 'the rest'); assert.equal(sum(many), sum(Array.from({ length: 30 }, (_, i) => ({ tokens: 100 - i })))); assert.equal(many.reduce((n, p) => n + p.files, 0), 30);
  assert.deepEqual(parts([]), []);
});

test('a part of the files stands for the rest', () => {
  const few = [{ path: 'a.c', size: 900 }, { path: 'b.c', size: 100 }]; assert.deepEqual(some(few), { pick: few, each: Infinity });
  assert.deepEqual(guessed(few, new Map([['a.c', [300, 900]], ['b.c', [40, 100]]])), [['a.c', 300], ['b.c', 40]]);
  // Four bytes a token in one kind, two in the other, and a giant that is like neither.
  const files = [...Array.from({ length: 2000 }, (_, i) => ({ path: `d/${i}.ts`, size: 1000 + (i % 7) * 500 })), ...Array.from({ length: 500 }, (_, i) => ({ path: `e/${i}.json`, size: 3000 })), { path: 'giant.ts', size: 3_000_000 }];
  const rate = (p: string) => (p === 'giant.ts' ? 1 : p.endsWith('.ts') ? 4 : 2), { pick, each } = some(files); assert.equal(each, EACH); assert.ok(pick.length <= 250 && pick.some((f) => f.path === 'giant.ts')); assert.equal(new Set(pick.map((f) => f.path)).size, pick.length);
  const g = guessed(files, new Map(pick.map((f) => { const b = Math.min(f.size, each); return [f.path, [b / rate(f.path), b]]; }))), real = files.reduce((n, f) => n + f.size / rate(f.path), 0);
  assert.ok(Math.abs(g.reduce((n, x) => n + x[1], 0) / real - 1) < 0.001);
});

test('the shelf says what the square shows', () => {
  const { repos } = JSON.parse(readFileSync(new URL('../data/repos.json', lib), 'utf8')) as { repos: { name: string; repo: string; tokens: number; files: number; parts: { tokens: number; files: number }[] }[] };
  for (const r of repos) { assert.equal(r.parts.reduce((n, p) => n + p.tokens, 0), r.tokens, r.name); assert.equal(r.parts.reduce((n, p) => n + p.files, 0), r.files); assert.equal(repoOf(r.repo), r.repo); }
  const doom = repos.find((r) => r.name === 'DOOM')!; assert.equal(verdict(doom.tokens), 'It fits twice.'); assert.equal(Math.round((doom.tokens * CALLS) / 1e6), 301);
  assert.equal(verdict(WHOLE), 'It just fits.'); assert.equal(verdict(WHOLE * 0.85), 'It fits, with 15% to spare.'); assert.equal(verdict(WHOLE + 1), 'Not quite. It’s a little too long.'); assert.equal(verdict(WHOLE * 7.15), 'No. It’s 7.2 times too long.');
  assert.equal(spelled(502_154, true), '502,154'); assert.equal(spelled(14_793_641, false), 'about 15 million'); assert.equal(spelled(885_951, false), 'about 890,000'); assert.equal(spelled(997_000, false), 'about 1 million'); assert.equal(round(5_118_222, false), '5,100,000');
});
