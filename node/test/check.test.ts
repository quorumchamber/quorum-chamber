// quorum check: the fold has to be the tree whose root the program keeps, and what it says has to follow what it found.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkSays, foldAll, funnel, printsOf, seatPath } from '../src/check.ts';
import { merkleRoot } from '../src/model/merkle.ts';

const list = randomBytes(19_200 * 32), CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

test('folding 19,200 prints gives the merkle root, in 15 folds and 19,203 hashes', () => {
  const f = foldAll(list);
  assert.ok(f.root.equals(merkleRoot(printsOf(list))));
  assert.deepEqual(f.rows.map((r) => r.length), [19200, 9600, 4800, 2400, 1200, 600, 300, 150, 75, 38, 19, 10, 5, 3, 2, 1]);
  assert.equal(f.hashes, 19_203);
  for (const odd of [1, 2, 3, 5, 77]) { const l = randomBytes(odd * 32); assert.ok(foldAll(l).root.equals(merkleRoot(printsOf(l))), `${odd} prints`); }
  assert.throws(() => foldAll(randomBytes(33)), /32 bytes a seat/);
});

test('a seat climbs to the root, and a seat with one bit off does not', () => {
  const root = foldAll(list).root, s = seatPath(list, 7231, root);
  assert.deepEqual({ expert: s.expert, layer: s.layer, steps: s.steps, right: s.right }, { expert: 63, layer: 31, steps: 15, right: true });
  const bent = Buffer.from(list); bent[7231 * 32] ^= 1;
  assert.equal(seatPath(bent, 7231, root).right, false);
  assert.ok(!foldAll(bent).root.equals(root));
  assert.throws(() => seatPath(list, 19_200, root), /seats are 0-19199/);
});

test('it says the same number only when Solana has it', () => {
  const f = foldAll(list), cli = 'npx quorumchamber';
  const same = checkSays(f, { root: f.root, slot: 487_000_000 }, { cli });
  assert.match(same, /The same number\. 19,203 hashes in \d[\d,]* ms, folded from all 19,200 seats of GLM-5\.2\./);
  assert.match(same, /slot 487,000,000/);
  assert.match(same, /seats can be claimed now, and nothing answers for it yet/);
  assert.doesNotMatch(same, /\x1b\[/);
  const other = checkSays(f, { root: randomBytes(32), slot: 1 }, { cli });
  assert.match(other, /These don't match/);
  assert.doesNotMatch(other, /The same number/);
  const away = checkSays(f, { error: 'fetch failed' }, { cli });
  assert.match(away, /Solana didn't answer: fetch failed/);
  assert.doesNotMatch(away, /The same number|don't match/);
  const lines = funnel(f.rows.map((r) => r.length));
  assert.equal(lines.length, 16);
  assert.equal(new Set(lines.map((l) => l.length)).size, 1, 'every line of the funnel is as long, so the counts stand in a column');
});

test('the command folds a list from a file, and leaves nothing behind when Solana is out of reach', async () => {
  const home = mkdtempSync(join(tmpdir(), 'quorum-check-')), dir = mkdtempSync(join(tmpdir(), 'quorum-prints-')), file = join(dir, 'glm-5.2.prints');
  writeFileSync(file, list);
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', CLI, 'check', '7231', '--prints', file], { timeout: 60_000, env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, QUORUM_RPC: 'http://127.0.0.1:9' } });
  assert.match(stdout, new RegExp(`this computer  ${foldAll(list).root.toString('hex').match(/.{8}/g)!.join(' ')}`));
  assert.match(stdout, /Solana didn't answer/);
  assert.match(stdout, /Seat 7,231 is expert 63 of layer 31\. Its print [0-9a-f]{16}… climbs to the root in 15 hashes: right\./);
  assert.deepEqual(readdirSync(home), []);
});
