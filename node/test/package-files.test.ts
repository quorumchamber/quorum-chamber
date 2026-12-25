// What `npm publish` sends: the files the quorum command loads and nothing of the servers we run ourselves.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src'), PKG = join(SRC, '../package.json');

/** Every file a program loads, by the names its source gives: imports, imports made later, and threads. */
function loads(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry) || !existsSync(entry)) return seen;
  seen.add(entry);
  for (const m of readFileSync(entry, 'utf8').matchAll(/(?:\bfrom|\bimport\(|\bimport|new URL\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) loads(join(dirname(entry), m[1].replace(/\.js$/, '.ts')), seen);
  return seen;
}

test('the package holds what the command loads, and none of our servers', () => {
  const used = loads(join(SRC, 'cli.ts')), all = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => join(SRC, f));
  const left = all.filter((f) => !used.has(f)).map((f) => `!dist/${relative(SRC, f).replace(/\.ts$/, '.js')}`).sort();
  const files = (JSON.parse(readFileSync(PKG, 'utf8')) as { files: string[] }).files;
  assert.ok(used.size > 20, 'the walk went somewhere');
  assert.deepEqual(files, ['dist', ...left, 'README.md'], 'package.json "files" leaves out what the command never loads');
});
