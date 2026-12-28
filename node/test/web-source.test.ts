import { test } from 'node:test';
import assert from 'node:assert/strict';
import { told } from '../../web/src/lib/readme.ts';
import { keepFiles, onGitHub, placeOf, whence } from '../../web/src/lib/source.ts';

const README = `# Lamp

A small tool that turns
the [desk lamp](https://example.com/lamp) on from a terminal.

## Install

Needs **Node 20**.

\`\`\`sh
npm install -g lamp-tool
lamp on
\`\`\`
`, FAQ = `Why is it dark?\n===============\n\nBecause the plug is out. Put the plug back in and run it again.\n`, MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n`;
const files = new Map([['LICENSE', MIT], ['README.md', README], ['docs/faq.rst', FAQ]]), repo = 'somebody/lamp';

test('every line the model reads is found in its file again', async () => {
  const text = await told([...files.keys()], async (p) => files.get(p)!), rows = Object.fromEntries(text.split('\n').map((l) => [l, placeOf(l, files)]));
  assert.deepEqual(Object.values(rows).map((p) => p && [p.path, p.lines]), [['LICENSE', null], ['README.md', [1, 1]], ['README.md', [3, 4]], ['README.md', [6, 6]], ['README.md', [8, 12]], ['docs/faq.rst', [1, 1]], ['docs/faq.rst', [4, 4]]], text);
});

test('a part of a line is found too, and what stands nowhere is not', () => {
  assert.deepEqual(placeOf('Put the plug back in and run it again.', files), { path: 'docs/faq.rst', lines: [4, 4] });
  assert.deepEqual(placeOf('…ool that turns the desk lamp on from a termi', files), { path: 'README.md', lines: [3, 4] });
  assert.equal(placeOf('Nobody wrote this sentence anywhere in the project.', files), null);
  assert.deepEqual(placeOf('This project is under the MIT license.', files), { path: 'LICENSE', lines: null });
  assert.equal(placeOf('This project is under the Apache License 2.0.', files), null);
});

test('the address on GitHub goes to the lines, and a folder of your own has none', () => {
  assert.equal(onGitHub(repo, { path: 'docs/a b.md', lines: [3, 4] }), 'https://github.com/somebody/lamp/blob/HEAD/docs/a%20b.md?plain=1#L3-L4');
  assert.equal(onGitHub(repo, { path: 'LICENSE', lines: null }), 'https://github.com/somebody/lamp/blob/HEAD/LICENSE');
  keepFiles({ text: 'one', repo, files }); keepFiles({ text: 'two', repo: null, files });
  assert.equal(whence('one', 'Because the plug is out.')?.url, 'https://github.com/somebody/lamp/blob/HEAD/docs/faq.rst?plain=1#L4');
  assert.deepEqual(whence('two', 'Because the plug is out.'), { path: 'docs/faq.rst', lines: [4, 4], url: null });
  assert.equal(whence('three', 'Because the plug is out.'), null);
});
