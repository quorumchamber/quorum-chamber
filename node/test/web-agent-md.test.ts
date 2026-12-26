import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8'), note = read('../../web/public/agent.md'), cli = read('../src/cli.ts');

test('every command an agent is told to run is one the package has', () => {
  const told = [...note.matchAll(/npx -y quorumchamber (\w+)([^`\n]*)/g)];
  assert.ok(told.length >= 6);
  for (const [, cmd, rest] of told) {
    assert.ok(cli.includes(`case '${cmd}':`), cmd);
    for (const [, flag] of rest.matchAll(/--([a-z-]+)/g)) assert.ok(cli.includes(`'${flag}'`) || cli.includes(`--${flag}`), `${cmd} --${flag}`);
  }
});

test('the lines it is told to look for are the ones a seat prints', () => {
  const sit = read('../src/seat/sit.ts');
  for (const said of ['reading the weights, while a live AI reads', 'Checked against the root on Solana. The next words that call you are yours.', 'calls answered', 'the same to the byte']) { assert.ok(note.includes(said), said); assert.ok(sit.includes(said), said); }
});

test('its addresses lead somewhere, and it names the right token', () => {
  const app = new URL('../../web/src/app/', import.meta.url);
  for (const [, path] of note.matchAll(/https:\/\/quorumchamber\.com\/([a-z0-9-]+)\/?/g)) assert.ok(['v1', 'mcp', 'agent'].includes(path) || existsSync(new URL(`${path}/`, app)), path);
  assert.ok(note.includes('7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM'));
  assert.match(note, /Only when your human tells you to and names the wallet/);
});

test('the page hands over the sentence that leads to it', () => assert.match(read('../../web/src/components/Agents.tsx'), /Read quorumchamber\.com\/agent\.md and take a seat for me\./));
