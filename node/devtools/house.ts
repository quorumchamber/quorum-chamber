// A test chain on 127.0.0.1 with a small model of made-up weights on it, one wallet that holds half its seats and serves them
// through a relay, and a house tab that pays for the second look: what second.ts and till.ts try their part on.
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
import { Seat } from '../src/seat/server.ts';
import { serveFiles } from '../test/published.ts';
import { C, Random } from '../test/random-moe.ts';
import { testChain, until } from './testchain.ts';

export const MODEL = 3, U = 1_000_000n;
const source = new Random(), ALL = [...Array(seatCount(C)).keys()], fresh = (conn: ConstructorParameters<typeof ChainReader>[0]) => new ChainReader(conn, undefined, 0);

export async function houseChain() {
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
  const money = async (to: PublicKey) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, to)).catch(() => null))?.value.amount ?? 0);
  const close = async () => { (line as unknown as { stop?: () => void; close?: () => void }).close?.(); await relay.close?.(); await site.close(); stop(); };
  return { conn, reader, cfg, usdc, fund, pay, wallet, nodeKey, node, seats, total: ALL.length, seat, house, tab, second, money, close };
}
