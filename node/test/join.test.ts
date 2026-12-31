import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';
import type { NodeAccount } from '../src/chain/program.ts';
import { DEMO_MODEL, GLM_MODEL, PRACTICE_MODEL, claimLink, holderAmong, keepHolder, keptHolder } from '../src/seat/join.ts';

const key = () => Keypair.generate().publicKey;
const holderFor = <T extends { node: NodeAccount }>(nodes: T[], nodeKey: PublicKey, want: { only?: string; kept?: string }) =>
  holderAmong([{ model: 2, nodes }], nodeKey, { only: want.only, kept: [want.kept ?? null] })?.node ?? null;
const node = (authority: PublicKey, nodeKey: PublicKey, seatCount = 8) => ({ node: { authority, nodeKey, seatCount } as NodeAccount });

test('a machine serves for the wallet that names its key', () => {
  const [me, other, wallet, stranger] = [key(), key(), key(), key()];
  const nodes = [node(stranger, other), node(wallet, me)];
  assert.equal(holderFor(nodes, me, {}), nodes[1]);
  assert.equal(holderFor([nodes[0]], me, {}), null, 'nobody has claimed for it yet');
  assert.equal(holderFor([node(wallet, me, 0)], me, {}), null, 'a node without seats is not a claim');
});

test('a stranger who writes the same key into their own node does not get the work', () => {
  const [me, wallet, stranger] = [key(), key(), key()], mine = node(wallet, me), theirs = node(stranger, me, 80);
  assert.equal(holderFor([theirs, mine], me, { kept: wallet.toBase58() }), mine, 'the wallet that joined first is kept');
  assert.throws(() => holderFor([theirs, mine], me, {}), /2 wallets name this machine's key.*--authority/);
  assert.equal(holderFor([theirs, mine], me, { only: wallet.toBase58() }), mine);
  assert.equal(holderFor([theirs], me, { only: wallet.toBase58() }), null, 'a named wallet is the only one served');
});

test('a wallet that gave its seats back can be followed by another', () => {
  const [me, before, now] = [key(), key(), key()], next = node(now, me);
  assert.equal(holderFor([node(before, me, 0), next], me, { kept: before.toBase58() }), next);
});

test('with two models watched, the wallet decides which one this machine serves', () => {
  const [me, wallet, stranger] = [key(), key(), key()], w = wallet.toBase58();
  const at = (demo: ReturnType<typeof node>[], practice: ReturnType<typeof node>[]) => [{ model: DEMO_MODEL, nodes: demo }, { model: PRACTICE_MODEL, nodes: practice }];
  assert.equal(holderAmong(at([], []), me, {}), null);
  assert.equal(holderAmong(at([node(wallet, me)], []), me, {})!.model, DEMO_MODEL);
  assert.equal(holderAmong(at([], [node(wallet, me)]), me, {})!.model, PRACTICE_MODEL, 'seats of the practice model are found with no flag');
  assert.equal(holderAmong(at([node(wallet, me)], [node(wallet, me)]), me, {})!.model, DEMO_MODEL, 'one wallet in both is not two strangers');
  assert.equal(holderAmong(at([node(wallet, me, 0)], [node(wallet, me)]), me, {})!.model, PRACTICE_MODEL, 'seats given back do not count');

  const theirs = at([node(stranger, me)], [node(wallet, me)]);
  assert.throws(() => holderAmong(theirs, me, {}), /2 wallets name this machine's key/);
  const kept = holderAmong(theirs, me, { kept: [null, w] })!;
  assert.deepEqual([kept.model, kept.node.node.authority.toBase58()], [PRACTICE_MODEL, w], 'a stranger in the first model does not take a machine kept in the second');
  assert.equal(holderAmong(at([node(wallet, me)], [node(wallet, me)]), me, { kept: [null, w] })!.model, DEMO_MODEL, 'the kept wallet moved to the demo model');
  assert.equal(holderAmong(theirs, me, { only: w })!.model, PRACTICE_MODEL);
});

test('the kept wallet is per key and per model, and a broken file is only forgotten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-join-')), path = join(dir, 'joined.json'), [a, b, w, v] = [key(), key(), key(), key()];
  assert.equal(keptHolder(path, a, 2), null);
  keepHolder(path, a, 2, w);
  keepHolder(path, b, 2, v);
  assert.deepEqual([keptHolder(path, a, 2), keptHolder(path, b, 2), keptHolder(path, a, 1)], [w.toBase58(), v.toBase58(), null]);
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  writeFileSync(path, '{');
  assert.equal(keptHolder(path, a, 2), null);
  rmSync(dir, { recursive: true });
});

test('the link carries the public key, the model and nothing else', () => {
  const k = key();
  assert.equal(claimLink(k), `https://quorumchamber.com/seat/?node=${k.toBase58()}&model=3#claim`);
  assert.equal(claimLink(k, PRACTICE_MODEL), `https://quorumchamber.com/seat/?node=${k.toBase58()}#claim`, 'the page reads a link with no model as the practice one');
  assert.equal(claimLink(k, GLM_MODEL), `https://quorumchamber.com/seat/?node=${k.toBase58()}&model=1#claim`, 'GLM-5.2 is named so the page opens on it');
});
