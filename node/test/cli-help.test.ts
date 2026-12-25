// Asking what a command does must never do it: claim signs with a wallet, and sit downloads a seat and starts answering.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;
const COMMANDS = [...readFileSync(CLI, 'utf8').matchAll(/^ {4}case '(\w+)': return/gm)].map((m) => m[1]);

/** Nothing outside is reachable from here, so a command that ran anyway would fail instead of working. */
async function say(...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), 'quorum-help-')), nowhere = 'http://127.0.0.1:9';
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', CLI, ...args], { timeout: 30_000, env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, QUORUM_RPC: nowhere, HTTPS_PROXY: nowhere, HTTP_PROXY: nowhere, NODE_USE_ENV_PROXY: '1' } });
  assert.deepEqual(readdirSync(home), [], `${args.join(' ')} left nothing behind`);
  return stdout;
}

test('--help and -h explain, whatever command they are put on', async () => {
  assert.ok(COMMANDS.includes('claim') && COMMANDS.includes('sit') && COMMANDS.length >= 11, COMMANDS.join(' '));
  const asked = [['--help'], ['-h'], ['claim', '--seats', '0-7', '--help'], ['sit', '-h'], ...COMMANDS.map((c) => [c, '--help'])];
  for (let i = 0; i < asked.length; i += 4) {
    const said = await Promise.all(asked.slice(i, i + 4).map((a) => say(...a)));
    said.forEach((s, j) => assert.match(s, /^Quorum [\d.]+: one mixture-of-experts model/, asked[i + j].join(' ')));
  }
  assert.equal((await say('sit', '--version')).trim(), VERSION);
});
