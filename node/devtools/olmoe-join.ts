// `quorum join` with real weights, from the first line it prints to USDC in the wallet: on a local validator (127.0.0.1
// only) that lists the live demo's model with its real root, a terminal shows its key, a wallet claims eight seats for it,
// the terminal reads them from the model maker's files, answers for them, and is paid. Then it is stopped and started
// again. Reads real weights, so it runs on GitHub: gh workflow run olmoe-seat.yml
import './github-only.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { bitmapLen, bitsOf, ins, pda } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Relay } from '../src/relay/relay.ts';
import { ACT_MAX, Arena, type QBatch } from '../src/real/arena.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { LocalExperts, OLMOE as C, seatCount } from '../src/real/moe.ts';
import { openSecond } from '../src/real/second.ts';
import { HubSource } from '../src/real/source.ts';
import { DEMO_MODEL } from '../src/seat/join.ts';
import { joinTerminal, testChain, until } from './testchain.ts';

const U = 1_000_000n, seats = [200, 201, 202, 203, 204, 205, 206, 207], source = new HubSource(C.repo, C.revision);

let said = () => '';

async function main() {
  const { conn, admin, holder: fund, pay, usdc, stop } = await testChain();
  const prints = readFileSync(new URL('../../web/public/olmoe.prints', import.meta.url)), leaves = [...Array(seatCount(C)).keys()].map((s) => prints.subarray(s * 32, s * 32 + 32)), weightsRoot = merkleTree(leaves).root;
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: DEMO_MODEL, name: C.name, weightsRoot, layers: C.layers, denseLayers: 0, experts: C.experts, topK: C.topK, hidden: C.hidden, expertBytes: moeSeatBytes(C) })], [admin]);

  const relay = new Relay(), relayUrl = await relay.listen(), wallet = await fund(1, 8_000n), home = mkdtempSync(join(tmpdir(), 'quorum-home-'));
  const terminal = joinTerminal(home, relayUrl, '--redeem-every', '3'), t0 = Date.now();
  said = terminal.said;
  await until('the machine\'s key', () => terminal.said().includes('waiting for the claim'));
  const key = new PublicKey(terminal.said().match(/this machine +(\w+)/)![1]);
  assert.ok(terminal.said().includes(`?node=${key.toBase58()}&model=${DEMO_MODEL}#claim`), 'the link names the demo\'s model');

  // What the page has the wallet sign.
  await conn.confirmTransaction(await conn.requestAirdrop(key, 0.05 * LAMPORTS_PER_SOL), 'confirmed');
  const reader = new ChainReader(conn, undefined, 0), cfg = await reader.config(), node = pda.node(pda.model(DEMO_MODEL), wallet.publicKey), at = Date.now();
  await sendIxs(conn, [
    ins.registerNode(wallet.publicKey, DEMO_MODEL, key, `${relayUrl}/k/${key.toBase58()}`, 0),
    ins.setSeats(wallet.publicKey, DEMO_MODEL, 0, bitsOf(seats, bitmapLen(seatCount(C))), await reader.ata(wallet.publicKey, cfg.seatMint)),
  ], [wallet]);
  await until('eight seats served', () => /attached/.test(terminal.said()), 120);
  console.log(`from the claim to serving: ${((Date.now() - at) / 1000).toFixed(1)} s`);
  for (const s of seats) assert.match(terminal.said(), new RegExp(`seat ${s}: read and packed, matches the chain`));

  const house = await fund(1, 0n), session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n), own = new LocalExperts(new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 }), C);
  await pay(house.publicKey, 5n);
  await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
  await own.load(source, seats);
  const second = await openSecond({ c: C, source, reader, model: DEMO_MODEL, tab, session: session.secretKey, share: 1, dailyMicro: 5n * U, onTrouble: (l) => console.log(`trouble: ${l}`) });
  const t = 32, x: QBatch = { q: Int16Array.from({ length: t * C.hidden }, () => Math.floor(Math.random() * (2 * ACT_MAX + 1)) - ACT_MAX), scale: Float64Array.from({ length: t }, () => 0.001 + Math.random() / 500), t, n: C.hidden };
  const jobs = seats.flatMap((seat) => [...Array(t).keys()].map((tok) => ({ seat, tok })));
  second.look.note(x, jobs, own.answer(x, jobs));
  await second.look.done();
  const v = second.view();
  assert.deepEqual([v.asked, v.same, v.caught], [jobs.length, jobs.length, 0]);
  console.log(`${v.asked} calls to the terminal, ${v.same} the same bytes as our own copy`);

  await until('the payout', () => /redeemed \$/.test(terminal.said()));
  const got = BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, wallet.publicKey))).value.amount);
  assert.equal(got.toString(), v.paidMicro, 'the wallet got what was signed');
  console.log(`the wallet has ${Number(got) / 1e6} USDC (local prices are 1,000x)`);
  const first = terminal.said();
  terminal.p.kill('SIGINT');
  await until('the end of the first run', () => terminal.p.exitCode !== null || terminal.p.signalCode !== null);

  const back = Date.now(), again = joinTerminal(home, relayUrl);
  said = again.said;
  await until('seats served again', () => /attached/.test(again.said()));
  console.log(`started again and serving in ${((Date.now() - back) / 1000).toFixed(1)} s`);
  assert.equal([...again.said().matchAll(/already here, matches the chain/g)].length, seats.length);
  assert.doesNotMatch(again.said(), /read and packed/);
  console.log(`\n$ quorum join        (${((back - t0) / 1000).toFixed(0)} s)\n${first.trim()}\n\n$ quorum join        (again)\n${again.said().trim()}`);
  if (process.argv[2]) writeFileSync(process.argv[2], `${first.trim()}\n----\n${again.said().trim()}\n`);
  again.p.kill('SIGINT');
  second.close();
  await relay.close?.();
  stop();
  process.exit(0);
}

main().catch((e) => { console.error(e); console.error(`\nthe terminal said:\n${said()}`); process.exit(1); });
