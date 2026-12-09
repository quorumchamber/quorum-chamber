#!/usr/bin/env node
// quorum: take seats, serve them, see the chamber, open a tab, ask.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { CLI, HOME_DIR, NAME, VERSION } from './brand.ts';
import { loadKeypair, signer } from './keys.ts';
import { bitmapLen, bitsOf, hasBit, ins, pda, seatCount } from './chain/program.ts';
import { ChainReader } from './chain/reader.ts';
import { programError, sendIxs } from './chain/send.ts';
import { holderRateBp, seated } from './pricing.ts';
import { TOY, encode, floorWeights, seatCountOf, show } from './model/toy.ts';
import { Seat } from './seat/server.ts';
import { redeemAll } from './seat/redeem.ts';
import { Swarm, discover } from './floor/swarm.ts';

type Flags = Record<string, string | true>;

function parse(argv: string[]): { cmd: string[]; flags: Flags } {
  const cmd: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
      else flags[k] = true;
    } else cmd.push(a);
  }
  return { cmd, flags };
}

const str = (f: Flags, k: string, d?: string) => (typeof f[k] === 'string' ? (f[k] as string) : d);
const need = (f: Flags, k: string) => {
  const v = str(f, k);
  if (!v) throw new Error(`--${k} is required`);
  return v;
};

/** "0-99,120,300-310" → seat numbers. */
export function parseSeats(spec: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
    const [a, b] = part.split('-').map((x) => Number(x));
    const hi = b === undefined ? a : b;
    if (!Number.isInteger(a) || !Number.isInteger(hi) || a < 0 || hi < a || hi >= max) throw new Error(`bad seat range "${part}" (seats are 0-${max - 1})`);
    for (let s = a; s <= hi; s++) out.add(s);
  }
  return [...out].sort((x, y) => x - y);
}

const rpc = (f: Flags) => new Connection(str(f, 'rpc', process.env.QUORUM_RPC ?? 'http://127.0.0.1:8899')!, 'confirmed');
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;

const HELP = `${NAME} ${VERSION}: one mixture-of-experts model, held seat by seat by many machines.

  ${CLI} atlas  --model 1                         who holds which seats, and the front bench
  ${CLI} claim  --model 1 --seats 0-799 --wallet <keypair.json> [--endpoint https://…] [--node-key <keypair.json>]
  ${CLI} seat   --model 1 --wallet <keypair.json> --node-key <keypair.json> [--port 7401] [--redeem-every 600]
  ${CLI} tab    open --deposit 5 --wallet <keypair.json> | close --id <n> --wallet <keypair.json>
  ${CLI} ask    "prompt" --model 1 --tab <n> --wallet <keypair.json> [--tokens 32]

Every command reads --rpc (or QUORUM_RPC). v${VERSION} serves the toy model (${TOY.name}); the GLM-5.2 seat runtime is
the Colibri patch described in docs/COLIBRI.md.`;

async function atlas(f: Flags) {
  const reader = new ChainReader(rpc(f));
  const id = Number(str(f, 'model', '1'));
  const [cfg, model, nodes] = await Promise.all([reader.config(), reader.model(id), reader.nodes(id)]);
  const total = seatCount(model);
  const covered = new Set<number>();
  const held = cfg.seatMint.equals(PublicKey.default) ? null : await reader.balances(nodes.map((n) => n.node.authority), cfg.seatMint);
  console.log(`${model.name}: ${total} seats, ${model.frontCount} on the front bench, ${nodes.length} nodes`);
  nodes.forEach(({ address, node }, i) => {
    for (let s = 0; s < total; s++) if (hasBit(node.seats, s)) covered.add(s);
    const ok = seated(cfg, node.seatCount, node.frontCount, held ? held[i] : null);
    console.log(`  ${address.toBase58().slice(0, 8)}  ${String(node.seatCount).padStart(6)} seats  ${String(node.frontCount).padStart(4)} front  ${ok ? 'seated' : 'not enough held'}  ${node.endpoint}`);
  });
  console.log(`covered: ${covered.size}/${total} (${((covered.size / total) * 100).toFixed(1)}%)`);
}

async function claim(f: Flags) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const wallet = loadKeypair(need(f, 'wallet'));
  const id = Number(str(f, 'model', '1'));
  const model = await reader.model(id);
  const seats = parseSeats(need(f, 'seats'), seatCount(model));
  const cfg = await reader.config();
  const nodeAddr = pda.node(pda.model(id), wallet.publicKey);
  if (!(await conn.getAccountInfo(nodeAddr))) {
    const nodeKey = str(f, 'node-key') ? loadKeypair(need(f, 'node-key')).publicKey : wallet.publicKey;
    await sendIxs(conn, [ins.registerNode(wallet.publicKey, id, nodeKey, need(f, 'endpoint'), Number(str(f, 'region', '0')))], [wallet]);
    console.log(`registered ${nodeAddr.toBase58()}`);
  }
  const holder = cfg.seatMint.equals(PublicKey.default) ? undefined : await reader.ata(wallet.publicKey, cfg.seatMint);
  const bits = bitsOf(seats, bitmapLen(seatCount(model)));
  for (let off = 0; off < bits.length; off += 800) {
    await sendIxs(conn, [ins.setSeats(wallet.publicKey, id, off, bits.subarray(off, off + 800), holder)], [wallet]);
  }
  console.log(`holding ${seats.length} seats of ${model.name}`);
}

async function serve(f: Flags) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const id = Number(str(f, 'model', '1'));
  const wallet = new PublicKey(str(f, 'authority') ?? loadKeypair(need(f, 'wallet')).publicKey);
  const nodeKey = loadKeypair(need(f, 'node-key'));
  const [cfg, model] = await Promise.all([reader.config(), reader.model(id)]);
  if (model.name !== TOY.name || seatCountOf(TOY) !== seatCount(model)) throw new Error(`v${VERSION} serves ${TOY.name} only; ${model.name} needs the Colibri seat runtime`);
  const address = pda.node(pda.model(id), wallet);
  const node = (await reader.nodes(id)).find((n) => n.address.equals(address))?.node;
  if (!node) throw new Error('no node for this wallet: run claim first');
  const seats = [...Array(seatCount(model)).keys()].filter((s) => hasBit(node.seats, s));
  const chain = { tab: (t: PublicKey) => reader.tab(t), rateBp: async (payer: PublicKey) => holderRateBp(cfg, (await reader.holding(payer)) ?? 0n) };
  const seat = new Seat({
    shape: TOY, seats, node: address, chain, pricePerMCalls: cfg.pricePerMCalls, creditMicro: BigInt(str(f, 'credit', '20000')!),
    store: join(HOME_DIR, 'seats', `${address.toBase58()}.json`), host: str(f, 'host', '127.0.0.1'), port: Number(str(f, 'port', '7401')),
  });
  console.log(`serving ${seats.length} seats at ${await seat.listen()}`);
  const every = Number(str(f, 'redeem-every', '600')) * 1000;
  setInterval(async () => {
    for (const r of await redeemAll({ conn, reader, caller: nodeKey, modelId: id, authority: wallet, ledgers: seat.ledgers, minMicro: 10_000n })) {
      console.log(r.ok ? `redeemed ${usd(r.cumulative)} from ${r.tab.slice(0, 8)}` : `redeem refused (${r.error}) for ${r.tab.slice(0, 8)}`);
    }
  }, every);
}

const tabsFile = join(HOME_DIR, 'tabs.json');
type SavedTab = { id: string; session: number[]; payer: string };
const loadTabs = (): SavedTab[] => {
  try {
    return JSON.parse(readFileSync(tabsFile, 'utf8'));
  } catch {
    return [];
  }
};

async function tab(f: Flags, sub: string) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const wallet = loadKeypair(need(f, 'wallet'));
  const cfg = await reader.config();
  if (sub === 'open') {
    const id = BigInt(Date.now());
    const session = Keypair.generate();
    const deposit = BigInt(Math.round(Number(need(f, 'deposit')) * 1e6));
    await sendIxs(conn, [ins.openTab(wallet.publicKey, cfg.settleMint, id, deposit, session.publicKey)], [wallet]);
    mkdirSync(HOME_DIR, { recursive: true });
    writeFileSync(tabsFile, JSON.stringify([...loadTabs(), { id: id.toString(), session: [...session.secretKey], payer: wallet.publicKey.toBase58() }]), { mode: 0o600 });
    console.log(`tab ${id} open with ${usd(deposit)}: ${pda.tab(wallet.publicKey, id).toBase58()}`);
  } else if (sub === 'close') {
    const id = BigInt(need(f, 'id'));
    const t = pda.tab(wallet.publicKey, id);
    const acc = await reader.tab(t);
    if (!acc) throw new Error('no such tab');
    if (acc.closingAt === 0n) {
      await sendIxs(conn, [ins.requestClose(wallet.publicKey, t)], [wallet]);
      console.log(`closing: seats have ${cfg.closeGraceSecs}s to redeem, then run this again`);
    } else {
      await sendIxs(conn, [ins.closeTab(wallet.publicKey, t, acc.mint)], [wallet]);
      console.log('closed: the rest is back in your wallet');
    }
  } else throw new Error('tab open | tab close');
}

async function ask(f: Flags, prompt: string) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const id = Number(str(f, 'model', '1'));
  const wallet = loadKeypair(need(f, 'wallet'));
  const saved = loadTabs().find((t) => t.id === need(f, 'tab') && t.payer === wallet.publicKey.toBase58());
  if (!saved) throw new Error('no saved session for that tab on this machine');
  const cfg = await reader.config();
  const replicas = await discover(reader, id);
  const rateBp = holderRateBp(cfg, (await reader.holding(wallet.publicKey)) ?? 0n);
  const swarm = new Swarm({
    shape: TOY, floor: floorWeights(TOY), tab: pda.tab(wallet.publicKey, BigInt(saved.id)), sign: signer(Uint8Array.from(saved.session)),
    pricePerMCalls: cfg.pricePerMCalls, rateBp, creditMicro: 20_000n, replicas, crossCheck: 0.1, probation: 3,
  });
  await swarm.refresh(reader, id);
  const out = await swarm.generate(encode(prompt), Number(str(f, 'tokens', '32')));
  await swarm.settle();
  console.log(show(out.tokens));
  for (const r of replicas) if (r.calls > 0n) console.log(`  ${r.label}: ${r.calls} calls, ${usd(swarm.owed(r))}${r.bad ? ` (dropped: ${r.bad})` : ''}`);
}

async function main() {
  const { cmd, flags } = parse(process.argv.slice(2));
  switch (cmd[0]) {
    case 'atlas': return atlas(flags);
    case 'claim': return claim(flags);
    case 'seat': return serve(flags);
    case 'tab': return tab(flags, cmd[1] ?? '');
    case 'ask': return ask(flags, cmd.slice(1).join(' '));
    case 'version': return console.log(VERSION);
    default: console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`${CLI}: ${programError(e)}`);
  process.exit(1);
});
