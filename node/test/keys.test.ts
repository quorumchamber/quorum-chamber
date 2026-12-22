import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Keypair } from '@solana/web3.js';
import { keypairFor, loadKeypair, ownKeypair } from '../src/keys.ts';

const save = (path: string, k: Keypair) => writeFileSync(path, JSON.stringify([...k.secretKey]));

test('a machine makes its node key once, keeps it private and uses it again', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'quorum-keys-')), 'home', 'node.json');
  const first = ownKeypair(path);
  assert.equal(first.made, true);
  // Windows has no such bits: there the person's own folder keeps others out.
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  const again = ownKeypair(path);
  assert.equal(again.made, false);
  assert.ok(again.key.publicKey.equals(first.key.publicKey));
  assert.ok(loadKeypair(path).publicKey.equals(first.key.publicKey));
});

test('the key goes to the same folder from wherever the command is typed, with or without HOME', () => {
  const { HOME: _home, QUORUM_HOME: _own, ...env } = process.env;
  const brand = new URL('../src/brand.ts', import.meta.url).href, tsx = import.meta.resolve('tsx');
  const from = (cwd: string) => execFileSync(process.execPath, ['--import', tsx, '--input-type=module', '-e', `import { HOME_DIR } from ${JSON.stringify(brand)}; process.stdout.write(HOME_DIR)`], { cwd, env, encoding: 'utf8' });
  const [here, there] = [from(process.cwd()), from(tmpdir())];
  assert.equal(here, there);
  assert.ok(isAbsolute(here));
  assert.equal(here, join(homedir(), '.quorum'));
});

test('serving picks the key the node registered with, and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-keys-'));
  const [node, wallet, other] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  const [a, b, missing] = [join(dir, 'node.json'), join(dir, 'id.json'), join(dir, 'none.json')];
  save(a, node);
  save(b, wallet);
  assert.ok(keypairFor(node.publicKey, [a, b])?.publicKey.equals(node.publicKey));
  assert.ok(keypairFor(wallet.publicKey, [missing, a, b])?.publicKey.equals(wallet.publicKey));
  assert.equal(keypairFor(other.publicKey, [missing, a, b]), null);
});
