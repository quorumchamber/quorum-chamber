#!/usr/bin/env node
// quorum: take seats, serve them, see the chamber, open a tab, ask.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { CLI, HOME_DIR, NAME, TYPED, VERSION } from './brand.ts';
import { askAtHome, askGlm, askLive, piped } from './asking.ts';
import { askPaid } from './paying.ts';
import { serveMcp } from './mcp-local.ts';
import { fitsSays, sizesIn, sold } from './fits.ts';
import { how } from './how.ts';
import { keypairFor, loadKeypair, ownKeypair, signer } from './keys.ts';
import { bitmapLen, bitsOf, hasBit, ins, pda, seatCount, type ConfigAccount, type ModelAccount, type NodeAccount } from './chain/program.ts';
import { ChainReader, maskRpc } from './chain/reader.ts';
import { programError, sendIxs } from './chain/send.ts';
import { holderRateBp, seated } from './pricing.ts';
import { TOY, encode, floorWeights, show } from './model/toy.ts';
import { Seat } from './seat/server.ts';
import { stayAwake } from './seat/awake.ts';
import { DEMO_MODEL, FLASH_MODEL, GLM_MODEL, PRACTICE_MODEL, claimLink, holderAmong, keepHolder, keptHolder } from './seat/join.ts';
import { API_URL, FLOOR_URL } from './seat/guest.ts';
import { makeKey, makePass, PASS_DAYS } from './seat/key.ts';
import { narrate } from './seat/narrate.ts';
import { listOf, openSeats, printOnChain, seatFolder } from './seat/open.ts';
import { checkSays, foldAll, readList, seatPath } from './check.ts';
import { faceLines } from './face.ts';
import { redeemAll } from './seat/redeem.ts';
import { seatsReport } from './seat/report.ts';
import { opening } from './seat/guest-screen.ts';
import { lookAhead, sit, type Ahead } from './seat/sit.ts';
import { repo } from './repo.ts';
import { onchainLines, readOnchain } from './onchain.ts';
import { Swarm, discover } from './floor/swarm.ts';
import { callCounts, resumeCalls, type CallCounts } from './floor/carry.ts';
import { Checkpoint, FIRST, LAYERS, PER } from './glm/checkpoint.ts';
import { keepSeat } from './glm/shelf.ts';
import { expertWeights, tryExpert } from './glm/trial.ts';
import { attach, Relay, RELAY_URL, relayEndpoint, relayOf } from './relay/relay.ts';

// A library under ours asks for Node's old punycode module, and the warning it prints would land in the middle of a drawn screen.
(process as { noDeprecation?: boolean }).noDeprecation = true;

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

const mustBeOpen = (m: ModelAccount) => { if (!m.active) throw new Error(`the ${seatCount(m).toLocaleString('en-US')} seats of ${m.name} are not open to claim yet. The ones that are: ${CLI} claim --seats 0-7`); };
/** Whatever this comes to within `ms`, or why it didn't. */
const within = <T>(ms: number, p: Promise<T>): Promise<T | Error> => {
  let t: NodeJS.Timeout;
  const late = new Promise<Error>((done) => { t = setTimeout(() => done(new Error('no answer')), ms); });
  return Promise.race([p.catch((e: Error) => e), late]).finally(() => clearTimeout(t));
};
/** The models whose seats are open today. The first is used when --model is left out, unless the wallet holds only the other. */
const OPEN = [DEMO_MODEL, GLM_MODEL, FLASH_MODEL, PRACTICE_MODEL];
const named = (f: Flags) => (str(f, 'model') === undefined ? null : Number(str(f, 'model')));
const nodesOf = (reader: ChainReader, ids: number[]) => Promise.all(ids.map(async (model) => ({ model, nodes: await reader.nodes(model) })));
const keptFor = (key: PublicKey, ids: number[]) => ids.map((id) => keptHolder(JOINED, key, id));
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

  ${CLI} sit                     work inside the live demo for a while: no wallet, no tokens, nothing to sign
  ${CLI} join                    hold seats from this machine, claimed with a browser wallet such as Phantom
  ${CLI} claim  --seats 0-7      or claim with a wallet file: 1,000 tokens held for each
  ${CLI} seat                    serve them, and redeem what they are owed every 10 minutes, once it comes to a cent
  ${CLI} seats                   your own seats: backed, reachable, and paid so far
  ${CLI} key                     use your seats yourself: a key for any app that takes an OpenAI base URL
  ${CLI} key --friend            a link that lets a friend ask on your seats: 2,000 tokens a day, or --friend 5000
  ${CLI} atlas                   who holds which seats, and the front bench
  ${CLI} expert [seat]           make one real GLM-5.2 expert into a seat here, and check it on Solana
  ${CLI} ask "<question>"        ask the live model from here, or about a file: ${CLI} ask "who signed it" < contract.txt
  ${CLI} ask --pay "<question>"  buy the answer for a cent of USDC from --wallet, settled on Solana with the holders who checked it
  ${CLI} ask --home "<question>" run the floor on this computer: your words stay here, the live seats get only rows of numbers
  ${CLI} ask --glm "<question>"  ask GLM-4.7-Flash, a bigger open GLM model cut into 2,944 seats, and see how many it called
  ${CLI} mcp --wallet <file>     a tool for Claude Code, Cursor or any agent: asks for free, and buys answers for a cent from --wallet
  ${CLI} how <tool> <question>   ask this computer's own manuals: ${CLI} how tar extract into another folder
  ${CLI} fits [16,24]            how much of GLM-5.2 this computer could hold, or a few with so many GB
  ${CLI} check [seat]            fold all 19,200 of GLM-5.2's seat prints here and hold the result against Solana
  ${CLI} repo [folder]           could GLM-5.2 read all of this code at once? Counted here. Or ask: ${CLI} repo "how do I build it"
  ${CLI} onchain                Quorum's program, settings and models, read from Solana by this computer

  ${CLI} claim  --seats 0-7 [--wallet <keypair.json>] [--node-key <keypair.json>] [--endpoint https://… | --relay https://…]
  ${CLI} seat   [--authority <wallet address>] [--node-key <keypair.json>] [--redeem-every 600] [--rpc-budget 60] [--let-sleep]
  ${CLI} tab    open --deposit 1 --wallet <keypair.json> | close --id <n> --wallet <keypair.json>
  ${CLI} ask    "prompt" --tab <n> --wallet <keypair.json> [--model 2] [--tokens 32]  paid from that tab, to the practice model
  ${CLI} relay  [--host 127.0.0.1] [--port 7400]  pass calls to seats that have no public address

sit takes one of the live demo's 1,024 seats, or up to 32 with --seats 8. A seat reads 12.6 MB once and keeps 6.3 MB of it
in ~/.quorum/olmoe. The demo reads a book out loud, this machine works out its share and the answers have to be the same
to the byte. Nobody's questions are sent to it, and nothing is paid for it.

The calls the live demo makes to a claimed seat count: a cent for every 5,000. For now we pay for them ourselves, at most
$1 a day for everybody together.

join prints a link. The wallet opens it anywhere, picks seats and signs once; this machine never sees the wallet's key.
Run join again after a restart and it goes straight back to serving.

claim and seat use the Solana command line's wallet (~/.config/solana/id.json) unless --wallet or --authority names
another, and a node key that claim makes in ~/.quorum/node.json unless --node-key does.

Seats answer only while their computer is awake. join and seat keep a Mac from falling asleep while it is plugged in and
its lid is open, and stop doing that when they end; --let-sleep leaves it alone.

Without --endpoint, claim gives the seat an address on the relay (${RELAY_URL} unless --relay says otherwise) and
seat connects out to it, so a machine behind a home router can hold seats. With --endpoint, seat listens on
--host/--port (default 127.0.0.1:7401) and that address must reach it.

Every command reads --rpc (or QUORUM_RPC), else the public mainnet endpoint, which is fine for a seat or two and slow
for sending in bulk. The node key pays the fee for each redeem, so give it a little SOL.

how sends the manual of that tool and your question to the live demo, and nothing else. A small open model picks the option,
and what you read is the manual's own words. A tool without a manual is asked for its --help.

repo counts a project in GLM-5.2's own tokens on this computer and sends nothing. With a question it sends the README and
docs, not the code, to the live demo, where a small open model answers and shows the line it went by.

expert reads about 75 MB of GLM-5.2 from the model's own published files, packs it to 20 MB, checks it against the number
on Solana for all 19,200 seats and compares its answers with the original's. It needs no wallet and signs nothing.
Seats are 0-19199; without one it picks for you.

Four models have seats open on Solana today, and --model picks one:
  3  OLMoE 7B, 1,024 seats, used unless --model says otherwise. It answers on https://quorumchamber.com/live/, and a
     share of its calls goes to holders for a second look. A seat reads 12.6 MB once and keeps 6.3 MB of it.
  1  GLM-5.2, 19,200 seats. A seat reads about 75 MB of the model's own published files once, keeps 20 MB and is
     checked against the root on Solana before it serves. No floor calls these seats yet, so they are held ahead.
  4  GLM-4.7-Flash, 2,944 seats from GLM-5.2's maker, 5 MB kept for each, held ahead the same way.
  2  ${TOY.name}, 80 very small seats that run the whole path for practice. ask uses this one with --tab.

  ${CLI} join --model 1          hold GLM-5.2 seats from this machine, claimed with a browser wallet
  ${CLI} claim --model 1 --seats 0-7    or with a wallet file
More at https://quorumchamber.com/seat/`;

/** The address floors will use: --endpoint as given, or this node key's path on a relay that is answering. */
async function endpointFor(f: Flags, nodeKey: PublicKey): Promise<string> {
  const given = str(f, 'endpoint');
  if (given) return given;
  const relay = (str(f, 'relay') ?? RELAY_URL).replace(/\/$/, '');
  const ok = await fetch(`${relay}/healthz`, { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
  if (!ok) throw new Error(`the relay ${relay} is not answering; pass --endpoint https://… if this machine has a public address`);
  return relayEndpoint(relay, nodeKey);
}

async function onchain(f: Flags) {
  const from = str(f, 'rpc', process.env.QUORUM_RPC ?? MAINNET_RPC) === MAINNET_RPC ? 'the public mainnet endpoint' : 'your own RPC endpoint';
  for (const line of onchainLines(await readOnchain(rpc(f)), from)) console.log(line);
}

async function atlas(f: Flags) {
  const reader = new ChainReader(rpc(f));
  const id = named(f) ?? DEMO_MODEL;
  const [cfg, model, nodes] = await Promise.all([reader.config(), reader.model(id), reader.nodes(id)]);
  const total = seatCount(model);
  const covered = new Set<number>();
  const held = cfg.seatMint.equals(PublicKey.default) ? null : await reader.balances(nodes.map((n) => n.node.authority), cfg.seatMint);
  console.log(`${model.name}: ${total} seats, ${model.frontCount} on the front bench, ${nodes.length} ${nodes.length === 1 ? 'node' : 'nodes'}${model.active ? '' : ', not open to claim yet'}`);
  nodes.forEach(({ address, node }, i) => {
    for (let s = 0; s < total; s++) if (hasBit(node.seats, s)) covered.add(s);
    const ok = seated(cfg, node.seatCount, node.frontCount, held ? held[i] : null);
    console.log(`  ${address.toBase58().slice(0, 8)}  ${String(node.seatCount).padStart(6)} seats  ${String(node.frontCount).padStart(4)} front  ${ok ? 'seated' : 'not enough held'}  ${node.endpoint}`);
  });
  console.log(`covered: ${covered.size}/${total} (${((covered.size / total) * 100).toFixed(1)}%)`);
}

/** The wallet asked about: the one named, else the one this machine serves for, else the Solana command line's. */
function whose(f: Flags, sets: Awaited<ReturnType<typeof nodesOf>>): PublicKey | null {
  const asked = str(f, 'authority');
  if (asked) return new PublicKey(asked);
  if (!str(f, 'wallet') && existsSync(NODE_KEY)) {
    const key = loadKeypair(NODE_KEY).publicKey, mine = holderAmong(sets, key, { kept: keptFor(key, sets.map((s) => s.model)) });
    if (mine) return mine.node.node.authority;
  }
  return str(f, 'wallet') || existsSync(SOLANA_WALLET) ? loadKeypair(walletFile(f)).publicKey : null;
}

async function mySeats(f: Flags) {
  const conn = rpc(f), reader = new ChainReader(conn);
  const one = named(f), [cfg, sets] = await Promise.all([reader.config(), nodesOf(reader, one === null ? OPEN : [one])]);
  const wallet = whose(f, sets);
  if (!wallet) return console.log(`this machine holds no seats yet: ${CLI} join`);
  const mine = sets.flatMap(({ model, nodes }) => nodes.filter((n) => n.node.authority.equals(wallet) && (one !== null || n.node.seatCount > 0)).map(({ node }) => ({ id: model, node })));
  if (!mine.length) return console.log(`${wallet.toBase58()} holds no seats${one === null ? '' : ` of ${(await reader.model(one)).name}`} yet: ${CLI} claim --seats 0-7`);
  for (const [i, { id, node }] of mine.entries()) {
    if (i) console.log('');
    await report(conn, reader, cfg, wallet, await reader.model(id), node);
  }
}

async function report(conn: Connection, reader: ChainReader, cfg: ConfigAccount, wallet: PublicKey, model: ModelAccount, node: NodeAccount) {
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
async function expert(f: Flags, given?: string) {
  const seat = given === undefined ? Math.floor(Math.random() * PER * LAYERS) : Number(given), mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`, s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const t0 = performance.now(), reading = expertWeights(new Checkpoint(), seat);
  if (Number.isInteger(seat)) console.log(`GLM-5.2 seat ${seat}: expert ${seat % PER} of layer ${FIRST + Math.floor(seat / PER)}\nreading it from the model's published files…`);
  const asked = new ChainReader(rpc(f)).model(GLM_MODEL).then(async (m) => ({ root: Buffer.from(m.weightsRoot), print: await printOnChain(m, seat) }));
  asked.catch(() => {});
  const w = await reading, count = w.g.length + w.u.length + w.d.length, readMs = performance.now() - t0, r = tryExpert(w, seat);
  console.log(`read       ${mb(count * 2)} in ${s(readMs)}: ${(count / 1e6).toFixed(1)} million weights`);
  console.log(`packed     ${mb(r.blob.length)} in ${s(r.packMs)}, 4 bits a weight`);
  const chain = await within(15_000, asked), print = chain instanceof Error ? r.known : chain.print, hex = (b: Buffer) => b.toString('hex').slice(0, 16);
  console.log(`print      ${hex(r.leaf)}${print && !print.equals(r.leaf) ? `, but this seat should be ${hex(print)}` : ''}`);
  if (print && !print.equals(r.leaf)) throw new Error('the packed seat is not the one that was checked, so it was not saved');
  console.log(chain instanceof Error ? `on Solana  not checked: ${maskRpc(chain.message)}` : `on Solana  in ${hex(chain.root)}, the number there for all 19,200`);
  console.log(`match      ${r.cosine.toFixed(3)} of 1 with the original's answers, on 16 random inputs`);
  console.log(`speed      ${r.callMs.toFixed(1)} ms a call on one core`);
  console.log(`room       half of this machine's memory holds ${Math.floor(totalmem() / 2 / r.blob.length).toLocaleString('en-US')} seats like it`);
  console.log(`saved      ${keepSeat(join(HOME_DIR, 'glm'), seat, r.blob)}\n\nGLM-5.2's seats are open to claim. To hold some from this machine: ${CLI} join --model 1`);
}

async function claim(f: Flags) {
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const wallet = loadKeypair(walletFile(f));
  const id = named(f) ?? DEMO_MODEL;
  const model = await reader.model(id);
  mustBeOpen(model);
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
  // The wallet may take the other model on the page, so both are watched and --model only says which one the link opens with.
  const first = named(f) ?? DEMO_MODEL, ids = OPEN.includes(first) ? [first, ...OPEN.filter((m) => m !== first)] : [first];
  if (named(f) !== null) mustBeOpen(await new ChainReader(rpc(f)).model(first));
  const own = str(f, 'node-key') ? { key: loadKeypair(need(f, 'node-key')), made: false } : ownKeypair(NODE_KEY);
  const key = own.key.publicKey, reader = new ChainReader(rpc(f));
  if (own.made) console.log(`made this machine's key in ${NODE_KEY}`);
  let shown = false, said = '';
  for (;;) {
    let sets: Awaited<ReturnType<typeof nodesOf>> | null = null;
    try {
      reader.forget('nodes');
      sets = await nodesOf(reader, ids);
      said = '';
    } catch (e) {
      const why = maskRpc((e as Error).message);
      if (why !== said) console.log(`Solana did not answer, trying again: ${(said = why)}`);
    }
    const mine = sets && holderAmong(sets, key, { only: str(f, 'authority'), kept: keptFor(key, ids) });
    if (mine) {
      const { model: id, node: { node } } = mine, wallet = node.authority;
      mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
      keepHolder(JOINED, key, id, wallet);
      console.log(`${shown ? 'claimed: ' : ''}${node.seatCount} ${node.seatCount === 1 ? 'seat' : 'seats'} held by ${wallet.toBase58()}`);
      return serve({ ...f, model: String(id), authority: wallet.toBase58() });
    }
    if (sets && !shown) {
      shown = true;
      await endpointFor({}, key);
      console.log(`\nthis machine  ${key.toBase58()}\n\nopen this where your wallet is, and claim its seats there:\n${claimLink(key, first)}\n\nwaiting for the claim. Leave this running: it starts serving by itself.`);
    }
    await new Promise((done) => setTimeout(done, Number(str(f, 'every', '10')) * 1000));
  }
}

async function serve(f: Flags) {
  const conn = rpc(f);
  const budgetPerMin = Number(str(f, 'rpc-budget', process.env.QUORUM_RPC_BUDGET ?? '60'));
  const reader = new ChainReader(conn, undefined, undefined, { budgetPerMin });
  const wallet = new PublicKey(str(f, 'authority') ?? loadKeypair(walletFile(f)).publicKey);
  const one = named(f), [cfg, sets] = await Promise.all([reader.config(), nodesOf(reader, one === null ? OPEN : [one])]);
  const held = sets.flatMap(({ model, nodes }) => nodes.filter((n) => n.address.equals(pda.node(pda.model(model), wallet))).map((n) => ({ ...n, id: model })));
  const { id, address, node } = held.find((n) => n.node.seatCount > 0) ?? held[0] ?? {};
  if (id === undefined || !address || !node) throw new Error('no node for this wallet: run claim first');
  const model = await reader.model(id), other = held.find((n) => n.id !== id && n.node.seatCount > 0);
  if (other) console.log(`serving ${model.name}. This wallet also holds ${other.node.seatCount} seats of model ${other.id}: ${CLI} seat --model ${other.id} serves those`);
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
  if (f['let-sleep'] !== undefined) console.log('its seats answer only while this computer is awake');
  else console.log(stayAwake() ? 'this Mac stays awake for its seats while it is plugged in and open (--let-sleep turns that off)' : 'keep this computer from going to sleep: its seats answer only while it is awake');
  if (id === DEMO_MODEL) console.log(`use these seats in your own apps too: ${CLI} key`);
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

/** What the holder's own apps need, made here from the key that serves the seats. The wallet isn't asked. */
const FRIEND_PAGE = 'https://quorumchamber.com/live/friend/', LENT = 2_000;

async function ownKey(f: Flags) {
  const file = str(f, 'node-key') ?? NODE_KEY;
  if (!existsSync(file)) throw new Error(`no node key at ${file}: ${CLI} join makes one`);
  const own = loadKeypair(file), lend = f['friend'];
  if (lend !== undefined) {
    // Told apart by the second it was made, so that each friend's use is counted by itself.
    const tokens = lend === true ? LENT : Number(lend);
    if (!Number.isInteger(tokens) || tokens < 100) throw new Error('--friend takes the tokens a day to lend, 100 or more');
    const pass = await makePass(own.publicKey.toBytes(), signer(own.secretKey), { tokens, number: Math.floor(Date.now() / 1000) & 65_535 });
    console.log(`${FRIEND_PAGE}#${pass}\n\nA friend who opens this asks on the live page ahead of the line, without a wallet. It uses up to ${(Math.floor(tokens / 100) * 100).toLocaleString('en-US')} tokens a day of your seats' share, for ${PASS_DAYS} days.\nAnyone with the link can look up which wallet holds the seats.`);
    return;
  }
  const k = own, key = await makeKey(k.publicKey.toBytes(), signer(k.secretKey));
  const res = await fetch(`${FLOOR_URL}/v1/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const got = (await res?.json().catch(() => null)) as { model?: string; seats?: number; day?: { tokens: number; left: number }; error?: { message: string } } | null;
  console.log(`base URL  ${API_URL}\nAPI key   ${key}${got?.model ? `\nmodel     ${got.model}` : ''}\n`);
  if (got?.day) console.log(`${got.seats} ${got.seats === 1 ? 'seat gives' : 'seats give'} you ${got.day.tokens.toLocaleString('en-US')} tokens a day, first in line. ${got.day.left.toLocaleString('en-US')} left today.`);
  else console.log(got?.error?.message ?? 'The demo did not answer just now. The key is good as it is.');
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
  // With --pay a wallet on this computer buys the answer for a cent, settled on Solana. `--pay "question"` reads as both.
  if (f.pay !== undefined) {
    const q = [typeof f.pay === 'string' ? f.pay : '', prompt].filter(Boolean).join(' ').trim();
    if (!q) return console.log(`Buy one answer for a cent of USDC: ${CLI} ask --pay "why is the sky blue" --wallet id.json`);
    await askPaid(q, loadKeypair(walletFile(f)));
    return;
  }
  // With --glm a bigger open model answers: GLM-4.7-Flash, on a server of its own.
  if (f.glm !== undefined) {
    const q = [typeof f.glm === 'string' ? f.glm : '', prompt].filter(Boolean).join(' ').trim();
    if (!q) return console.log(`Ask GLM-4.7-Flash, an open GLM model cut into 2,944 seats: ${CLI} ask --glm "why is the sky blue"`);
    return askGlm(q);
  }
  // With --home the floor runs here: the question and the answer never leave this computer, the seats get only numbers.
  if (f.home !== undefined) {
    const q = [typeof f.home === 'string' ? f.home : '', prompt].filter(Boolean).join(' ').trim();
    if (!q) return console.log(`Ask with the floor on this computer, so your words stay on it: ${CLI} ask --home "why is the sky blue"`);
    return askAtHome(q);
  }
  // Without a tab of your own it is the live demo that answers.
  if (f.tab === undefined) {
    // With a dash at the end it waits for as long as what comes through the pipe takes.
    const dash = / -$/.test(` ${prompt}`), text = await piped(dash ? 3_600_000 : undefined);
    if (dash) prompt = prompt.replace(/ ?-$/, '');
    if (!prompt.trim() && text === null) return console.log(`Ask the live model something: ${CLI} ask "why is the sky blue"\nOr about a file:            ${CLI} ask "who signed it" < contract.txt`);
    return askLive(prompt.trim(), text);
  }
  const conn = rpc(f);
  const reader = new ChainReader(conn);
  const id = named(f) ?? PRACTICE_MODEL;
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

const demoSeat = (f: Flags) => ({ account: () => new ChainReader(rpc(f)).model(DEMO_MODEL), open: { dir: join(HOME_DIR, 'olmoe'), memory: totalmem() } });

async function sitDown(f: Flags, ahead?: Ahead) {
  const many = str(f, 'seats'), one = str(f, 'seat'), stop = new AbortController(), whole = (v: string, name: string, from: number, to: number) => { const k = Number(v); if (!Number.isInteger(k) || k < from || k > to) throw new Error(`--${name} is a whole number from ${from} to ${to}`); return k; };
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => stop.abort());
  await sit({
    count: many === undefined ? 1 : whole(many, 'seats', 1, 32), seats: one === undefined ? undefined : [whole(one, 'seat', 0, 1023)], floor: str(f, 'floor'),
    ...demoSeat(f), ahead, from: ahead && Date.now(), out: process.stdout, signal: stop.signal,
  });
  process.exit(0);
}

/** `npx quorumchamber` and nothing else: one key away from working. Scripts still get the list of commands. */
async function front(f: Flags) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return console.log(HELP);
  console.log(opening(`${NAME} ${VERSION}. An open AI reads a book out loud to whoever takes a seat, and this computer can work inside it.`, [['Enter', 'take a seat: 12.6 MB to read, no wallet, nothing to sign'], ['or ask', 'type a question and watch its seats light up while it answers'], ['h', 'every command']], process.stdout.columns));
  // While the lines above are read: small things only, no weights before Enter.
  const ahead = lookAhead(demoSeat(f));
  for (;;) {
    const keys = createInterface({ input: process.stdin, output: process.stdout }), said = (await keys.question('  ').catch(() => 'q')).trim();
    keys.close();
    if (!said) return sitDown(f, ahead);
    if (/^q(?:uit)?$|^exit$/i.test(said)) break;
    if (/^h(?:elp)?$|^\?$/i.test(said)) { console.log(HELP); break; }
    await askLive(said, null).catch((e: Error) => console.log(`\n  ${e.message}\n`));
    console.log('  Ask it something else, or press Enter to take a seat.\n');
  }
  process.exit(0);
}

/** Nothing leaves this computer for it, and nothing comes: its memory's size is all that is read. */
function fits(said: string) {
  const gb = said ? sizesIn(said) : [sold(totalmem())];
  if (!gb) throw new Error(`say memory in GB: ${CLI} fits 16, or a few computers: ${CLI} fits 16,24,64`);
  console.log(fitsSays(gb, !said));
}

/** No weights and no wallet: GLM-5.2's list of seat prints, folded here, against the root its account on Solana holds. */
async function check(f: Flags, given?: string) {
  const seat = given === undefined ? undefined : Number(given.replace(/,/g, ''));
  if (seat !== undefined && !Number.isInteger(seat)) throw new Error(`name a seat by its number: ${CLI} check 7231`);
  const conn = rpc(f), chain = (async () => ({ root: Buffer.from((await new ChainReader(conn).model(GLM_MODEL)).weightsRoot), slot: await conn.getSlot() }))();
  chain.catch(() => {});
  const list = await readList(str(f, 'prints', listOf('glm-5.2'))!), folded = foldAll(list), got = await within(15_000, chain);
  const said = got instanceof Error ? { error: maskRpc(got.message) } : got;
  const path = seat === undefined ? undefined : seatPath(list, seat, 'error' in said ? folded.root : said.root);
  const color = !!process.stdout.isTTY && !process.env.NO_COLOR, face = path && color && (process.stdout.columns ?? 80) >= 77 ? faceLines(path.print) : undefined;
  console.log(checkSays(folded, said, { color, seat: path, face, cli: TYPED }));
}

async function runRelay(f: Flags) {
  const r = new Relay({ host: str(f, 'host', '127.0.0.1'), port: Number(str(f, 'port', process.env.PORT ?? '7400')) });
  console.log(`relay listening at ${await r.listen()}`);
}

async function main() {
  const raw = process.argv.slice(2), { cmd, flags } = parse(raw);
  // A question about a tool may have options in it: how rsync what does --delete do
  if (raw[0] === 'how' && raw.length > 3 && !raw[1].startsWith('-')) return how(raw.slice(1));
  if (raw[0] === 'repo' && raw.length > 2 && !raw[1].startsWith('-') && !['--help', '-h'].includes(raw.at(-1)!)) return repo(raw.slice(1));
  // Asked about, a command isn't run: claim signs, and sit starts working.
  if (flags.help !== undefined || cmd.includes('-h')) return console.log(HELP);
  if (flags.version !== undefined) return console.log(VERSION);
  switch (cmd[0]) {
    case undefined: return front(flags);
    case 'how': return cmd.length > 2 ? how(raw.slice(1)) : console.log(`Name a tool and say what you want from it: ${CLI} how tar extract into another folder`);
    case 'sit': return sitDown(flags);
    case 'atlas': return atlas(flags);
    case 'claim': return claim(flags);
    case 'join': return join_(flags);
    case 'seats': return mySeats(flags);
    case 'seat': return serve(flags);
    case 'key': return ownKey(flags);
    case 'tab': return tab(flags, cmd[1] ?? '');
    case 'ask': return ask(flags, cmd.slice(1).join(' '));
    case 'mcp': return serveMcp(loadKeypair(walletFile(flags)));
    case 'relay': return runRelay(flags);
    case 'expert': return expert(flags, cmd[1]);
    case 'fits': return fits(cmd.slice(1).join(','));
    case 'check': return check(flags, cmd[1]);
    case 'repo': return repo(cmd.slice(1));
    case 'onchain': return onchain(flags);
    case 'version': return console.log(VERSION);
    default: console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`${CLI}: ${maskRpc(programError(e))}`);
  process.exit(1);
});
