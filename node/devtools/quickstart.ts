// The guide, run exactly as a holder types it, on a local validator (127.0.0.1 only): `quorum claim --seats …` for the
// practice model, then `quorum seat`, which finds by itself which model the wallet holds. Somebody opens a tab and asks, and the holder's wallet has to end up with USDC.
//
//   npx tsx devtools/quickstart.ts      (needs `anchor build --arch v3` in ../program first; about a minute)
//   CLI=<folder>/node_modules/quorumchamber/dist/cli.js npx tsx devtools/quickstart.ts      the same with an installed package
import { spawn, type ChildProcess } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { createMint, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import { loadKeypair } from '../src/keys.ts';
import { ins, programId } from '../src/chain/program.ts';
import { sendIxs } from '../src/chain/send.ts';
import { Relay } from '../src/relay/relay.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { TOY, expertBlob, expertBytesOf, expertWeights, seatCountOf } from '../src/model/toy.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const RPC = 'http://127.0.0.1:28899';
const U = 1_000_000n;

const home = () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-home-'));
  const key = Keypair.generate();
  mkdirSync(join(dir, '.config/solana'), { recursive: true });
  writeFileSync(join(dir, '.config/solana/id.json'), JSON.stringify([...key.secretKey]), { mode: 0o600 });
  return { dir, key, wallet: join(dir, '.config/solana/id.json') };
};

const start = (dir: string, args: string[]) => {
  const env = { ...process.env, HOME: dir, QUORUM_RPC: RPC, QUORUM_HOME: '' };
  delete (env as Record<string, string | undefined>).QUORUM_HOME;
  if (process.env.CLI) return spawn(process.execPath, [process.env.CLI, ...args], { env });
  return spawn(join(here, '../node_modules/.bin/tsx'), [join(here, '../src/cli.ts'), ...args], { env });
};

const run = (dir: string, args: string[]) =>
  new Promise<string>((done, fail) => {
    const p = start(dir, args);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      console.log(`$ quorum ${args.join(' ')}\n${out.trim()}\n`);
      if (code === 0) done(out);
      else fail(new Error(out.trim()));
    });
  });

async function main() {
  const admin = Keypair.generate();
  const ledger = mkdtempSync(join(tmpdir(), 'quorum-ledger-'));
  const bin = join(process.env.HOME ?? '', '.local/share/solana/install/active_release/bin/solana-test-validator');
  const running: ChildProcess[] = [];
  running.push(spawn(bin, ['--reset', '--quiet', '--ledger', ledger, '--bind-address', '127.0.0.1', '--rpc-port', '28899', '--faucet-port', '29900', '--gossip-port', '28000', '--dynamic-port-range', '28001-28100', '--upgradeable-program', programId().toBase58(), join(root, 'program/target/deploy/quorum.so'), admin.publicKey.toBase58()], { stdio: 'ignore' }));
  const stop = () => running.forEach((p) => p.kill('SIGTERM'));
  process.on('exit', stop);
  const conn = new Connection(RPC, 'confirmed');
  for (let i = 0; ; i++) {
    try { await conn.getLatestBlockhash(); break; } catch { if (i > 120) throw new Error('local validator did not start'); await new Promise((r) => setTimeout(r, 500)); }
  }
  const air = async (k: PublicKey, sol: number) => conn.confirmTransaction(await conn.requestAirdrop(k, sol * LAMPORTS_PER_SOL), 'confirmed');
  await air(admin.publicKey, 100);
  const usdc = await createMint(conn, admin, admin.publicKey, null, 6);
  const token = await createMint(conn, admin, admin.publicKey, null, 6);
  await sendIxs(conn, [ins.initialize(admin.publicKey, usdc, { closeGraceSecs: 600n, minDeposit: U / 10n, seatUnit: 1_000n * U, frontMin: 1_000_000n * U, pricePerMCalls: 2_000n * U, tier1Min: 1_000_000n * U, tier1Bp: 2_000, tier2Min: 10_000_000n * U, tier2Bp: 3_500 })], [admin]);
  const weightsRoot = merkleRoot([...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s)))));
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: 2, name: TOY.name, weightsRoot, layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY) })], [admin]);
  await sendIxs(conn, [ins.setSeatMint(admin.publicKey, token)], [admin]);

  const relay = new Relay();
  const relayUrl = await relay.listen();
  const holder = home();
  const asker = home();
  const give = async (mint: PublicKey, to: PublicKey, amount: bigint) => mintTo(conn, admin, mint, (await getOrCreateAssociatedTokenAccount(conn, admin, mint, to)).address, admin, amount);
  await air(holder.key.publicKey, 1);
  await air(asker.key.publicKey, 1);
  await give(token, holder.key.publicKey, 80_000n * U);
  await give(usdc, asker.key.publicKey, 5n * U);

  // The two commands of the guide. --relay only points them at the local relay instead of the public one.
  const first = await run(holder.dir, ['claim', '--model', '2', '--seats', '0-7', '--relay', relayUrl]);
  assert.match(first, /made a node key/);
  assert.match(first, /holding 8 seats of toy-moe-80/);
  const nodeKeyFile = join(holder.dir, '.quorum/node.json');
  assert.equal(statSync(nodeKeyFile).mode & 0o777, 0o600);
  await air(loadKeypair(nodeKeyFile).publicKey, 0.05);
  const second = await run(holder.dir, ['claim', '--model', '2', '--seats', '0-79']);
  assert.doesNotMatch(second, /made a node key/);
  assert.match(second, /holding 80 seats of toy-moe-80/);

  const seat = start(holder.dir, ['seat', '--redeem-every', '4']);
  running.push(seat);
  let served = '';
  seat.stdout.on('data', (d) => (served += d));
  seat.stderr.on('data', (d) => (served += d));
  for (let i = 0; !served.includes('attached') && i < 60; i++) await new Promise((r) => setTimeout(r, 500));
  assert.match(served, /serving 80 seats/);

  const opened = await run(asker.dir, ['tab', 'open', '--deposit', '3', '--wallet', asker.wallet]);
  const tab = opened.match(/tab (\d+)/)![1];
  await run(asker.dir, ['ask', 'who holds the experts?', '--tab', tab, '--wallet', asker.wallet]);
  for (let i = 0; !served.includes('redeem') && i < 60; i++) await new Promise((r) => setTimeout(r, 500));
  console.log(`$ quorum seat\n${served.trim()}\n`);
  assert.match(served, /answered [0-9,]+ calls, worth/);
  const got = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, holder.key.publicKey));
  assert.ok(BigInt(got.value.amount) > 0n, 'the wallet was not paid');
  const printed = [...served.matchAll(/redeemed \$([\d.]+)/g)].reduce((n, m) => n + Number(m[1]), 0);
  assert.equal(printed.toFixed(6), Number(got.value.uiAmountString).toFixed(6), 'the node printed a different amount than the wallet got');
  const report = await run(holder.dir, ['seats']);
  assert.match(report, /seats +80 of toy-moe-80: 0-79/);
  assert.match(report, /holds 80,000 tokens, room for 80 seats/);
  assert.match(report, /seated +yes/);
  assert.match(report, /reachable +yes/);
  assert.ok(report.includes(`$${printed} in `), 'seats shows the amount the wallet got');
  console.log(`the holder's wallet went from 0 to ${got.value.uiAmountString} USDC (local prices are 1,000,000x)`);
  stop();
  await relay.close?.();
  [holder.dir, asker.dir, ledger].forEach((d) => rmSync(d, { recursive: true, force: true }));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
