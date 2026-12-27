// A project's documents, laid out so that a question about it can be looked up in them (web/src/lib/readme.ts, for /repo/).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
const { docs, licenseOf, prose, told } = await import(new URL('../../web/src/lib/readme.ts', import.meta.url).href) as typeof import('../../web/src/lib/readme.ts');

test('a README as a paragraph a line, its commands next to their sentence', () => {
  const md = '---\ntitle: x\n---\n# Thing\n\n[![Build](https://a/b.svg)](https://a) ![logo](x.png)\n\nA **fast** `thing` for\n[Node.js](https://nodejs.org).\n\n## Table of contents\n- [Install](#install)\n- [Use](#use)\n\n## Install\n\nRun this:\n\n```sh\nnpm install thing\nthing --init\n```\n\nOr from source:\n\n    make\n    make install\n\n* one\n* two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nUsage\n-----\nSee [the docs](docs/use.md) or <https://x.y/z>. &copy; a_b_c\n';
  assert.deepEqual(prose(md).split('\n'), ['=== Thing ===', 'A fast thing for Node.js (https://nodejs.org).', '=== Table of contents ===', '=== Install ===', 'Run this: npm install thing · thing --init', 'Or from source: make · make install', '- one', '- two', 'a, b', '1, 2', '=== Usage ===', 'See the docs or https://x.y/z. &copy; a_b_c']);
  assert.equal(prose('```\nonly code'), 'only code'); assert.equal(prose(''), ''); assert.equal(prose('\ufeffHi\r\nthere\r\n'), 'Hi there');
  assert.equal(prose('Title\n=====\n\ntext\n'), '=== Title ===\ntext');
});

test('reStructuredText: a command stands with the sentence above it, and links read as text', () => {
  assert.equal(prose('Install Flask\n-------------\n\nUse this to install\nFlask:\n\n.. code-block:: sh\n    :caption: x\n\n    $ pip install Flask\n    $ flask run\n\nSee :doc:`/quickstart` or :doc:`the overview <index>`, or `Click <https://c.x/>`_.\n\n.. _Click: https://c.x/\n\n.. note::\n    Mind the gap.\n\n.. toctree::\n\n    a\n'),
    '=== Install Flask ===\nUse this to install Flask: $ pip install Flask · $ flask run\nSee /quickstart or the overview, or Click (https://c.x/).\nMind the gap.');
});

test('long and strange documents take no time', () => {
  const t = performance.now(); for (const x of ['['.repeat(60_000), '**a'.repeat(30_000), '`'.repeat(60_000), '<a '.repeat(30_000), '![['.repeat(30_000), '_x '.repeat(40_000), '<!--'.repeat(20_000), '| '.repeat(60_000), ':a'.repeat(40_000), '`a <'.repeat(30_000), ':doc:`'.repeat(20_000)]) prose(x);
  assert.ok(performance.now() - t < 4_000, String(performance.now() - t));
});

test('what is read of a project, the likeliest first', () => {
  const f = (path: string, size = 100) => ({ path, size });
  assert.deepEqual(docs([f('src/a.ts'), f('LICENSE'), f('docs/use.md'), f('README.md'), f('README.zh.md'), f('README_KO.md'), f('CHANGELOG.md'), f('CODE_OF_CONDUCT.md'), f('INSTALL'), f('test/README.md'), f('node_modules/x/README.md'), f('packages/a/README.md'), f('i18n/ko/README.md'), f('empty.md', 0), f('CONTRIBUTING.pt_br.md')]), ['LICENSE', 'README.md', 'INSTALL', 'docs/use.md', 'packages/a/README.md']);
  assert.equal(docs([...Array.from({ length: 90 }, (_, i) => f(`docs/${i}.md`)), f('LICENSE-MIT')])[0], 'LICENSE-MIT', 'no pile of documentation comes in its place');
  assert.equal(docs(Array.from({ length: 90 }, (_, i) => f(`docs/${i}.md`))).length, 40);
});

test('which license it is, by its sentences', () => {
  const root = new URL('../node_modules/', import.meta.url); let read = 0;
  for (const d of readdirSync(root)) {
    let says = '', file = ''; try { says = JSON.parse(readFileSync(new URL(`${d}/package.json`, root), 'utf8')).license; file = readdirSync(new URL(`${d}/`, root)).find((x) => /^licen[sc]e/i.test(x)) ?? ''; } catch { continue; }
    const want = ({ MIT: 'the MIT license', 'Apache-2.0': 'the Apache License 2.0', ISC: 'the ISC license', 'BSD-3-Clause': 'the BSD 3-Clause license', 'BSD-2-Clause': 'the BSD 2-Clause license' } as Record<string, string>)[says]; if (!file || !want) continue;
    assert.equal(licenseOf(readFileSync(new URL(`${d}/${file}`, root), 'utf8')), want, d); read++;
  }
  assert.ok(read > 5, `${read} licenses read`);
  assert.equal(licenseOf('GNU GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007'), 'the GNU GPL, version 3'); assert.equal(licenseOf('Use it as you like, but ask me.'), null);
  assert.equal(licenseOf('Choose the RSALv2, or the Server Side Public License v1, or the GNU Affero General Public License v3'), null);
});

test('its license is read however long the documentation is, and two are both named', async () => {
  const mit = 'Permission is hereby granted, free of charge, to any person obtaining a copy', files: Record<string, string> = { 'LICENSE-APACHE': 'Apache License\nVersion 2.0, January 2004', 'LICENSE-MIT': mit, ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`docs/${i}.md`, 'It does this and that. '.repeat(400)])) };
  const t = await told(docs(Object.keys(files).map((path) => ({ path, size: 9 }))), async (p) => files[p]);
  assert.match(t, /^This project comes with 2 licenses: the Apache License 2\.0, in its file LICENSE-APACHE, and the MIT license, in its file LICENSE-MIT\.\n/);
});

test('its license stands in front, and a document that fails is left out', async () => {
  const files: Record<string, string> = { 'README.md': `# Thing\n\n${'It does this and that. '.repeat(20)}`, LICENSE: 'Permission is hereby granted, free of charge, to any person obtaining a copy' };
  const t = await told(['README.md', 'gone.md', 'LICENSE'], async (p) => { if (!files[p]) throw new Error('404'); return files[p]; });
  assert.match(t, /^This project is under the MIT license\. That is what its file LICENSE says\.\n=== Thing ===\nIt does/); assert.equal(await told([], async () => 'x'), ''); assert.equal(await told(['a.md'], async () => { throw new Error('offline'); }), '');
  assert.ok((await told(Array.from({ length: 40 }, (_, i) => `${i}.md`), async () => 'word '.repeat(5_000))).length <= 120_000);
});
