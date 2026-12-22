import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { keypairFor, loadKeypair, ownKeypair } from '../src/keys.ts';

const save = (path: string, k: Keypair) => writeFileSync(path, JSON.stringify([...k.secretKey]));

test('a machine makes its node key once, keeps it private and uses it again', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'quorum-keys-')), 'home', 'node.json');
  const first = ownKeypair(path);
  assert.equal(first.made, true);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const again = ownKeypair(path);
  assert.equal(again.made, false);
  assert.ok(again.key.publicKey.equals(first.key.publicKey));
  assert.ok(loadKeypair(path).publicKey.equals(first.key.publicKey));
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
