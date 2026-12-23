#!/usr/bin/env node
// quorum: take seats, serve them, see the chamber, open a tab, ask.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { join } from 'node:path';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { CLI, HOME_DIR, NAME, VERSION } from './brand.ts';
import { keypairFor, loadKeypair, ownKeypair, signer } from './keys.ts';
import { bitmapLen, bitsOf, hasBit, ins, pda, seatCount } from './chain/program.ts';
import { ChainReader, maskRpc } from './chain/reader.ts';
import { programError, sendIxs } from './chain/send.ts';
import { holderRateBp, seated } from './pricing.ts';
import { TOY, encode, floorWeights, show } from './model/toy.ts';
import { Seat } from './seat/server.ts';
import { claimLink, holderFor, keepHolder, keptHolder } from './seat/join.ts';
import { narrate } from './seat/narrate.ts';
import { openSeats, seatFolder } from './seat/open.ts';
import { redeemAll } from './seat/redeem.ts';
import { seatsReport } from './seat/report.ts';
import { Swarm, discover } from './floor/swarm.ts';
import { callCounts, resumeCalls, type CallCounts } from './floor/carry.ts';
import { Checkpoint, FIRST, PER } from './glm/checkpoint.ts';
import { keepSeat } from './glm/shelf.ts';
import { expertWeights, tryExpert } from './glm/trial.ts';
import { attach, Relay, RELAY_URL, relayEndpoint, relayOf } from './relay/relay.ts';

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

/** The model whose seats are open today, used when --model is left out. */
const OPEN_MODEL = '2';
const SOLANA_WALLET = join(homedir(), '.config', 'solana', 'id.json');
const NODE_KEY = join(HOME_DIR, 'node.json');
const JOINED = join(HOME_DIR, 'joined.json');

/** --wallet, else the wallet the Solana command line already uses. */
function walletFile(f: Flags): string {
  const given = str(f, 'wallet');
  if (given) return given;
  if (!existsSync(SOLANA_WALLET)) throw new Error(`no wallet at ${SOLANA_WALLET}: pass --wallet <keypair.json>`);
  return SOLANA_WALLET;
}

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

export const MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
const rpc = (f: Flags) => new Connection(str(f, 'rpc', process.env.QUORUM_RPC ?? MAINNET_RPC)!, 'confirmed');
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;

const HELP = `${NAME} ${VERSION}: one mixture-of-experts model, held seat by seat by many machines.

  ${CLI} join                    hold seats from this machine, claimed with a browser wallet such as Phantom
  ${CLI} claim  --seats 0-7      or claim with a wallet file: 1,000 tokens held for each
  ${CLI} seat                    serve them, and redeem what they earn every 10 minutes
  ${CLI} seats                   your own seats: backed, reachable, and paid so far
  ${CLI} atlas                   who holds which seats, and the front bench
  ${CLI} expert [seat]           make one real GLM-5.2 expert into a seat here, and time it

  ${CLI} claim  --seats 0-7 [--wallet <keypair.json>] [--node-key <keypair.json>] [--endpoint https://… | --relay https://…]
  ${CLI} seat   [--authority <wallet address>] [--node-key <keypair.json>] [--redeem-every 600] [--rpc-budget 60]
  ${CLI} tab    open --deposit 1 --wallet <keypair.json> | close --id <n> --wallet <keypair.json>
  ${CLI} ask    "prompt" --model 2 --tab <n> --wallet <keypair.json> [--tokens 32]
  ${CLI} relay  [--host 127.0.0.1] [--port 7400]  pass calls to seats that have no public address

join prints a link. The wallet opens it anywhere, picks seats and signs once; this machine never sees the wallet's key.
Run join again after a restart and it goes straight back to serving.

claim and seat use the Solana command line's wallet (~/.config/solana/id.json) unless --wallet or --authority names
another, and a node key that claim makes in ~/.quorum/node.json unless --node-key does. --model is 2 unless given.

Without --endpoint, claim gives the seat an address on the relay (${RELAY_URL} unless --relay says otherwise) and
seat connects out to it, so a machine behind a home router can hold seats. With --endpoint, seat listens on
--host/--port (default 127.0.0.1:7401) and that address must reach it.

Every command reads --rpc (or QUORUM_RPC), else the public mainnet endpoint, which is fine for a seat or two and slow
for sending in bulk. The node key pays the fee for each redeem, so give it a little SOL.

expert reads about 75 MB of GLM-5.2 from the model's own published files, packs it to 20 MB and compares its answers
with the original's. It needs no wallet and signs nothing. Seats are 0-19199; without one it picks from layer 3.

v${VERSION} serves the toy chamber, model 2 (${TOY.name}). It can hold GLM-5.2 seats too, once that model is listed as
model 1: seat reads each one from the published files (75 MB), packs it to 20 MB and checks it against the chain.
Nothing calls those seats before a live GLM-5.2 floor exists. More at https://quorumchamber.com/seat/`;

/** The address floors will use: --endpoint as given, or this node key's path on a relay that is answering. */
async function endpointFor(f: Flags, nodeKey: PublicKey): Promise<string> {
  const given = str(f, 'endpoint');
  if (given) return given;
  const relay = (str(f, 'relay') ?? RELAY_URL).replace(/\/$/, '');
  const ok = await fetch(`${relay}/healthz`, { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
  if (!ok) throw new Error(`the relay ${relay} is not answering; pass --endpoint https://… if this machine has a public address`);
  return relayEndpoint(relay, nodeKey);
}

async function atlas(f: Flags) {
  const reader = new ChainReader(rpc(f));
  const id = Number(str(f, 'model', OPEN_MODEL));
  const [cfg, model, nodes] = await Promise.all([reader.config(), reader.model(id), reader.nodes(id)]);
  const total = seatCount(model);
  const covered = new Set<number>();
  const held = cfg.seatMint.equals(PublicKey.default) ? null : await reader.balances(nodes.map((n) => n.node.authority), cfg.seatMint);
  console.log(`${model.name}: ${total} seats, ${model.frontCount} on the front bench, ${nodes.length} ${nodes.length === 1 ? 'node' : 'nodes'}`);
  nodes.forEach(({ address, node }, i) => {
    for (let s = 0; s < total; s++) if (hasBit(node.seats, s)) covered.add(s);
    const ok = seated(cfg, node.seatCount, node.frontCount, held ? held[i] : null);
    console.log(`  ${address.toBase58().slice(0, 8)}  ${String(node.seatCount).padStart(6)} seats  ${String(node.frontCount).padStart(4)} front  ${ok ? 'seated' : 'not enough held'}  ${node.endpoint}`);
  });
  console.log(`covered: ${covered.size}/${total} (${((covered.size / total) * 100).toFixed(1)}%)`);
}

/** The wallet asked about: the one named, else the one this machine serves for, else the Solana command line's. */
function whose(f: Flags, model: number, nodes: Awaited<ReturnType<ChainReader['nodes']>>): PublicKey | null {
  const named = str(f, 'authority');
  if (named) return new PublicKey(named);
  if (!str(f, 'wallet') && existsSync(NODE_KEY)) {
    const key = loadKeypair(NODE_KEY).publicKey, mine = holderFor(nodes, key, { kept: keptHolder(JOINED, key, model) });
    if (mine) return mine.node.authority;
  }
  return str(f, 'wallet') || existsSync(SOLANA_WALLET) ? loadKeypair(walletFile(f)).publicKey : null;
}

async function mySeats(f: Flags) {
  const conn = rpc(f), reader = new ChainReader(conn);
  const id = Number(str(f, 'model', OPEN_MODEL));
  const [cfg, model, nodes] = await Promise.all([reader.config(), reader.model(id), reader.nodes(id)]);
  const wallet = whose(f, id, nodes);
  if (!wallet) return console.log(`this machine holds no seats of ${model.name} yet: ${CLI} join`);
  const node = nodes.find((n) => n.node.authority.equals(wallet))?.node;
  if (!node) return console.log(`${wallet.toBase58()} holds no seats of ${model.name} yet: ${CLI} claim --seats 0-7`);
  const [held, keyLamports, reachable, decimals] = await Promise.all([
    reader.holding(wallet),
    conn.getBalance(node.nodeKey),
    fetch(`${node.endpoint.replace(/\/$/, '')}/v1/seat`, { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false),
    cfg.seatMint.equals(PublicKey.default) ? 6 : conn.getTokenSupply(cfg.seatMint).then((s) => s.value.decimals),
  ]);
  const seats = [...Array(seatCount(model)).keys()].filter((s) => hasBit(node.seats, s));
  for (const l of seatsReport({ wallet: wallet.toBase58(), model: model.name, seats, node, cfg, held, decimals, keyLamports, reachable, now: Date.now() / 1000 })) console.log(l);
}

/** A real GLM-5.2 expert on this machine: read, packed, compared, timed and kept. */
async function expert(given?: string) {
  const seat = given === undefined ? Math.floor(Math.random() * PER) : Number(given), mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`, s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const t0 = performance.now(), reading = expertWeights(new Checkpoint(), seat);
  if (Number.isInteger(seat)) console.log(`GLM-5.2 seat ${seat}: expert ${seat % PER} of layer ${FIRST + Math.floor(seat / PER)}\nreading it from the model's published files…`);
  const w = await reading, count = w.g.length + w.u.length + w.d.length, readMs = performance.now() - t0, r = tryExpert(w, seat);
  console.log(`read       ${mb(count * 2)} in ${s(readMs)}: ${(count / 1e6).toFixed(1)} million weights`);
  console.log(`packed     ${mb(r.blob.length)} in ${s(r.packMs)}, 4 bits a weight`);
  const same = r.known?.equals(r.leaf);
  console.log(`print      ${r.leaf.toString('hex').slice(0, 16)}${same === undefined ? '' : same ? ', the same as every other copy of this seat' : `, but this seat should be ${r.known!.toString('hex').slice(0, 16)}`}`);
  if (same === false) throw new Error('the packed seat is not the one that was checked, so it was not saved');
  console.log(`match      ${r.cosine.toFixed(3)} of 1 with the original's answers, on 16 random inputs`);
  console.log(`speed      ${r.callMs.toFixed(1)} ms a call on one core`);
  console.log(`room       half of this machine's memory holds ${Math.floor(totalmem() / 2 / r.blob.length).toLocaleString('en-US')} seats like it`);
  console.log(`saved      ${keepSeat(join(HOME_DIR, 'glm'), seat, r.blob)}\n\nGLM-5.2 seats are not open to claim yet. The ones that are: ${CLI} claim --seats 0-7`);
}

async function claim(f: Flags) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const wallet = loadKeypair(walletFile(f));
  const id = Number(str(f, 'model', OPEN_MODEL));
  const model = await reader.model(id);
  const seats = parseSeats(need(f, 'seats'), seatCount(model));
  const cfg = await reader.config();
  const nodeAddr = pda.node(pda.model(id), wallet.publicKey);
  if (!(await conn.getAccountInfo(nodeAddr))) {
    const own = str(f, 'node-key') ? { key: loadKeypair(need(f, 'node-key')), made: false } : ownKeypair(NODE_KEY);
    const nodeKey = own.key.publicKey;
    if (own.made) console.log(`made a node key in ${NODE_KEY}\nsend ${nodeKey.toBase58()} a little SOL: it pays the fee on each payout`);
    const endpoint = await endpointFor(f, nodeKey);
    await sendIxs(conn, [ins.registerNode(wallet.publicKey, id, nodeKey, endpoint, Number(str(f, 'region', '0')))], [wallet]);
    console.log(`registered ${nodeAddr.toBase58()} at ${endpoint}`);
  } else if (str(f, 'endpoint') || str(f, 'relay')) {
    const node = (await reader.nodes(id)).find((n) => n.address.equals(nodeAddr))?.node;
    const endpoint = node && (await endpointFor(f, str(f, 'node-key') ? loadKeypair(need(f, 'node-key')).publicKey : node.nodeKey));
    if (node && endpoint && node.endpoint !== endpoint) {
      await sendIxs(conn, [ins.updateNode(wallet.publicKey, id, { endpoint })], [wallet]);
      console.log(`moved ${nodeAddr.toBase58()} to ${endpoint}`);
    }
  }
  const holder = cfg.seatMint.equals(PublicKey.default) ? undefined : await reader.ata(wallet.publicKey, cfg.seatMint);
  const bits = bitsOf(seats, bitmapLen(seatCount(model)));
  for (let off = 0; off < bits.length; off += 800) {
    await sendIxs(conn, [ins.setSeats(wallet.publicKey, id, off, bits.subarray(off, off + 800), holder)], [wallet]);
  }
  console.log(`holding ${seats.length} seats of ${model.name}`);
}

/** Seats claimed from a browser wallet: this machine shows its key, waits for a wallet to name it, then serves. */
async function join_(f: Flags) {
  const id = Number(str(f, 'model', OPEN_MODEL)), kept = JOINED;
  const own = str(f, 'node-key') ? { key: loadKeypair(need(f, 'node-key')), made: false } : ownKeypair(NODE_KEY);
  const key = own.key.publicKey, reader = new ChainReader(rpc(f));
  if (own.made) console.log(`made this machine's key in ${NODE_KEY}`);
  let shown = false, said = '';
  for (;;) {
    let nodes: Awaited<ReturnType<ChainReader['nodes']>> | null = null;
    try {
      reader.forget('nodes');
      nodes = await reader.nodes(id);
      said = '';
    } catch (e) {
      const why = maskRpc((e as Error).message);
      if (why !== said) console.log(`Solana did not answer, trying again: ${(said = why)}`);
    }
    const mine = nodes && holderFor(nodes, key, { only: str(f, 'authority'), kept: keptHolder(kept, key, id) });
    if (mine) {
      const wallet = mine.node.authority;
      mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
      keepHolder(kept, key, id, wallet);
      console.log(`${shown ? 'claimed: ' : ''}${mine.node.seatCount} ${mine.node.seatCount === 1 ? 'seat' : 'seats'} held by ${wallet.toBase58()}`);
      return serve({ ...f, authority: wallet.toBase58() });
    }
    if (nodes && !shown) {
      shown = true;
      await endpointFor({}, key);
      console.log(`\nthis machine  ${key.toBase58()}\n\nopen this where your wallet is, and claim its seats there:\n${claimLink(key)}\n\nwaiting for the claim. Leave this running: it starts serving by itself.`);
    }
    await new Promise((done) => setTimeout(done, Number(str(f, 'every', '10')) * 1000));
  }
}

async function serve(f: Flags) {
  const conn = rpc(f);
  const budgetPerMin = Number(str(f, 'rpc-budget', process.env.QUORUM_RPC_BUDGET ?? '60'));
  const reader = new ChainReader(conn, undefined, undefined, { budgetPerMin });
  const id = Number(str(f, 'model', OPEN_MODEL));
  const wallet = new PublicKey(str(f, 'authority') ?? loadKeypair(walletFile(f)).publicKey);
  const [cfg, model] = await Promise.all([reader.config(), reader.model(id)]);
  const address = pda.node(pda.model(id), wallet);
  const node = (await reader.nodes(id)).find((n) => n.address.equals(address))?.node;
  if (!node) throw new Error('no node for this wallet: run claim first');
  const nodeKey = str(f, 'node-key') ? loadKeypair(need(f, 'node-key')) : keypairFor(node.nodeKey, [NODE_KEY, ...(str(f, 'authority') ? [] : [walletFile(f)])]);
  if (!nodeKey) throw new Error(`this node signs with ${node.nodeKey.toBase58()}: pass --node-key with its keypair file`);
  const seats = [...Array(seatCount(model)).keys()].filter((s) => hasBit(node.seats, s));
  const runtime = await openSeats({ model, seats, dir: join(HOME_DIR, seatFolder(model.name)), memory: totalmem(), log: (m) => console.log(m) });
  const chain = {
    tab: (t: PublicKey) => reader.tab(t),
    rateBp: async (payer: PublicKey) => holderRateBp(cfg, (await reader.holding(payer)) ?? 0n),
    redeemed: async (t: PublicKey, n: PublicKey, key: PublicKey) => (await reader.slip(t, n, key))?.redeemed ?? 0n,
  };
  const relay = str(f, 'relay') ?? relayOf(node.endpoint, nodeKey.publicKey);
  const seat = new Seat({
    runtime, node: address, chain, rpc: () => ({ calls: reader.rpcCalls, refused: reader.refused }), pricePerMCalls: cfg.pricePerMCalls, creditMicro: BigInt(str(f, 'credit', '20000')!),
    store: join(HOME_DIR, 'seats', `${address.toBase58()}.json`),
    host: str(f, 'host', '127.0.0.1'), port: Number(str(f, 'port', '7401')),
  });
  if (relay) {
    attach({ relay, hear: (...call) => seat.hear(...call), key: nodeKey.publicKey, sign: signer(nodeKey.secretKey), onState: (m) => console.log(m) });
    console.log(`serving ${seats.length} seats through ${relay}`);
  } else console.log(`serving ${seats.length} seats at ${await seat.listen()}`);
  narrate(seat, (line) => console.log(line), usd);
  const every = Number(str(f, 'redeem-every', '600')) * 1000;
  setInterval(async () => {
    try {
      for (const r of await redeemAll({ conn, reader, caller: nodeKey, modelId: id, authority: wallet, ledgers: seat.ledgers, minMicro: 10_000n, over: (t) => seat.forget(t) })) {
        if (r.closed) console.log(`${r.tab.slice(0, 8)} is closed: the SOL its slip held is back in the wallet`);
        else console.log(r.ok ? `redeemed ${usd(r.paid)} from ${r.tab.slice(0, 8)}` : `redeem refused (${maskRpc(r.error ?? '')}) for ${r.tab.slice(0, 8)}`);
      }
    } catch (e) {
      console.log(`redeem skipped this round: ${maskRpc((e as Error).message)}`);
    }
  }, every);
}

const tabsFile = join(HOME_DIR, 'tabs.json');
type SavedTab = { id: string; session: number[]; payer: string; calls?: CallCounts };
const loadTabs = (): SavedTab[] => {
  try {
    return JSON.parse(readFileSync(tabsFile, 'utf8'));
  } catch {
    return [];
  }
};

const saveTabs = (tabs: SavedTab[]) => writeFileSync(tabsFile, JSON.stringify(tabs), { mode: 0o600 });

function rememberCalls(saved: SavedTab, counts: CallCounts) {
  const tabs = loadTabs();
  const mine = tabs.find((t) => t.id === saved.id && t.payer === saved.payer);
  if (!mine) return;
  mine.calls = counts;
  saveTabs(tabs);
}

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
  const id = Number(str(f, 'model', OPEN_MODEL));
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
  resumeCalls(replicas, saved.calls, (r) => swarm.owed(r));
  await swarm.refresh(reader, id);
  let out: Awaited<ReturnType<typeof swarm.generate>>;
  try {
    out = await swarm.generate(encode(prompt), Number(str(f, 'tokens', '32')));
    await swarm.settle();
  } finally {
    rememberCalls(saved, callCounts(replicas, saved.calls));
  }
  console.log(show(out.tokens));
  for (const r of replicas) if (r.calls > 0n) console.log(`  ${r.label}: ${r.calls} calls, ${usd(swarm.owed(r))}${r.bad ? ` (dropped: ${r.bad})` : ''}`);
}

async function runRelay(f: Flags) {
  const r = new Relay({ host: str(f, 'host', '127.0.0.1'), port: Number(str(f, 'port', process.env.PORT ?? '7400')) });
  console.log(`relay listening at ${await r.listen()}`);
}

async function main() {
  const { cmd, flags } = parse(process.argv.slice(2));
  switch (cmd[0]) {
    case 'atlas': return atlas(flags);
    case 'claim': return claim(flags);
    case 'join': return join_(flags);
    case 'seats': return mySeats(flags);
    case 'seat': return serve(flags);
    case 'tab': return tab(flags, cmd[1] ?? '');
    case 'ask': return ask(flags, cmd.slice(1).join(' '));
    case 'relay': return runRelay(flags);
    case 'expert': return expert(cmd[1]);
    case 'version': return console.log(VERSION);
    default: console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`${CLI}: ${maskRpc(programError(e))}`);
  process.exit(1);
});
