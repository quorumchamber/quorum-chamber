// The second look, end to end on a local validator (127.0.0.1 only): a small model with made-up weights is listed, a wallet
// claims seats of it and serves them through a relay, the demo's floor answers a chat, the holder looks again at every
// call it can, and the USDC lands in its wallet. Then the floor starts over with nothing on disk and goes on where it was.
//
//   npx tsx devtools/second.ts
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { bitmapLen, bitsOf, ins, pda } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { signer } from '../src/keys.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { attach, Relay } from '../src/relay/relay.ts';
import { Arena } from '../src/real/arena.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { LocalExperts, expertLeaf, seatCount } from '../src/real/moe.ts';
import { openSecond } from '../src/real/second.ts';
import { openSeats } from '../src/seat/open.ts';
import { redeemAll } from '../src/seat/redeem.ts';
import { Seat } from '../src/seat/server.ts';
import { serveFiles } from '../test/published.ts';
import { C, Random, randomChamber } from '../test/random-moe.ts';
import { testChain, until } from './testchain.ts';

const MODEL = 3, U = 1_000_000n, source = new Random(), ALL = [...Array(seatCount(C)).keys()], fresh = (conn: ConstructorParameters<typeof ChainReader>[0]) => new ChainReader(conn, undefined, 0);

async function main() {
  const { conn, admin, holder: fund, pay, usdc, stop } = await testChain(), a = new Arena(), own = new LocalExperts(a, C);
  await own.load(source, ALL);
  const leaves = ALL.map((s) => expertLeaf(a, own.held.get(s)!)), weightsRoot = merkleTree(leaves).root, site = await serveFiles({ '/prints': Buffer.concat(leaves) });
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: MODEL, name: C.name, weightsRoot, layers: C.layers, denseLayers: 0, experts: C.experts, topK: C.topK, hidden: C.hidden, expertBytes: moeSeatBytes(C) })], [admin]);

  const relay = new Relay(), relayUrl = await relay.listen(), wallet = await fund(1, 40_000n), nodeKey = await fund(0.05, 0n), seats = ALL.filter((s) => s % 2 === 0), node = pda.node(pda.model(MODEL), wallet.publicKey);
  await sendIxs(conn, [ins.registerNode(wallet.publicKey, MODEL, nodeKey.publicKey, `${relayUrl}/k/${nodeKey.publicKey.toBase58()}`, 0)], [wallet]);
  const reader = fresh(conn), cfg = await reader.config();
  await sendIxs(conn, [ins.setSeats(wallet.publicKey, MODEL, 0, bitsOf(seats, bitmapLen(ALL.length)), await reader.ata(wallet.publicKey, cfg.seatMint))], [wallet]);
  const model = await reader.model(MODEL), runtime = await openSeats({ model, seats, dir: mkdtempSync(join(tmpdir(), 'quorum-second-')), memory: 1e9, printsUrl: `${site.base}/prints`, demo: { c: C, source } });
  const seat = new Seat({
    runtime, node, pricePerMCalls: cfg.pricePerMCalls, creditMicro: 20_000n, store: join(mkdtempSync(join(tmpdir(), 'quorum-second-')), 's.json'),
    chain: { tab: (t) => reader.tab(t), rateBp: async () => 0, redeemed: async (t, n, k) => (await reader.slip(t, n, k))?.redeemed ?? 0n },
  });
  let state = '';
  const line = attach({ relay: relayUrl, hear: (...call) => seat.hear(...call), key: nodeKey.publicKey, sign: signer(nodeKey.secretKey), onState: (m) => (state = m) });
  await until('the holder on the relay', () => state.includes('attached'));

  const house = await fund(1, 0n), session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n);
  await pay(house.publicKey, 5n);
  await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
  const second = () => openSecond({ c: C, source, reader: fresh(conn), model: MODEL, tab, session: session.secretKey, share: 1, pricePerMCalls: cfg.pricePerMCalls * 2n, dailyMicro: 5n * U, onTrouble: (l) => console.log(`trouble: ${l}`) });
  const chat = async (room: Awaited<ReturnType<typeof randomChamber>>, prompt: string) => {
    const t0 = performance.now(), text = await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt, maxTokens: 24, seed: 's' }) })).text(), ms = performance.now() - t0;
    assert.match(text, /event: done/);
    await room.floor.house!.look.done();
    return { ms, print: text.match(/"fingerprint":"(\w+)"/)![1] };
  };
  const money = async (to: PublicKey) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, to)).catch(() => null))?.value.amount ?? 0);

  const plain = await randomChamber(), before = await fetch(`${plain.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'who looks twice?', maxTokens: 24, seed: 's' }) }).then((r) => r.text());
  await plain.close();
  const room = await randomChamber({ second });
  await until('the second look', () => room.floor.house !== null);
  const one = await chat(room, 'who looks twice?'), v = room.floor.house!.view();
  assert.equal(one.print, before.match(/"fingerprint":"(\w+)"/)![1], 'the words changed because somebody looked again');
  assert.deepEqual([v.holders, v.seats, v.caught, v.same], [1, 32, 0, v.asked]);
  assert.ok(v.asked > 100, `${v.asked}`);
  const ledger = [...seat.ledgers.values()][0];
  assert.equal(ledger.calls, BigInt(v.asked));
  assert.equal(ledger.best!.cumulative.toString(), v.paidMicro);
  assert.equal(ledger.best!.cumulative, (ledger.calls * cfg.pricePerMCalls * 2n) / U, 'the house pays twice the program\'s price');
  console.log(`a chat of 24 words in ${one.ms.toFixed(0)} ms, then ${v.asked} of its calls again: ${v.same} the same, $${Number(v.paidMicro) / 1e6} signed (local prices are 1,000x)`);

  await room.close();
  const again = await randomChamber({ second });
  await until('the second look after a restart', () => again.floor.house !== null);
  assert.equal(again.floor.house!.pool.replicas[0].calls, ledger.calls, 'a floor with no disk must go on from the voucher it signed');
  await chat(again, 'and after a restart?');
  const w = again.floor.house!.view();
  assert.equal(ledger.calls, BigInt(v.asked + w.asked));
  assert.equal(ledger.best!.cumulative.toString(), w.paidMicro);

  const [r] = await redeemAll({ conn, reader, caller: nodeKey, modelId: MODEL, authority: wallet.publicKey, ledgers: seat.ledgers });
  assert.ok(r.ok, r.error);
  assert.equal(await money(wallet.publicKey), ledger.best!.cumulative);
  await again.floor.house!.meet();
  const { holders, ...list } = await (await fetch(`${again.url}/v1/holders`)).json() as ReturnType<NonNullable<typeof again.floor.house>['who']>, sum = ledger.best!.cumulative.toString();
  assert.deepEqual([list.model, list.seats, list.paidMicro, holders.length], [MODEL, ALL.length, sum, 1]);
  assert.deepEqual(holders[0], { wallet: wallet.publicKey.toBase58(), node: node.toBase58(), map: bitsOf(seats, bitmapLen(ALL.length)).toString('base64'), count: 32, calls: ledger.calls.toString(), signedMicro: sum, cashedMicro: sum, state: 'here', quietMs: null });
  console.log(`the list says ${holders[0].count} of ${list.seats} seats are held and $${Number(holders[0].cashedMicro) / 1e6} was cashed in`);
  console.log(`after a restart it went on at call ${v.asked + 1}, and the holder's wallet has ${Number(await money(wallet.publicKey)) / 1e6} USDC for ${ledger.calls} calls`);
  await again.close();
  (line as unknown as { stop?: () => void; close?: () => void }).close?.();
  await relay.close?.();
  await site.close();
  stop();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
