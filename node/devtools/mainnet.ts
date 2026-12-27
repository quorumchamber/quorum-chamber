// Mainnet launch, run by the founder. Every write is simulated against mainnet and printed first; nothing is sent
// without --yes, and on a terminal --yes still asks you to type the command name. Keys are read from the paths you
// pass and are never printed.
//
//   pnpm mainnet status
//   pnpm mainnet init       --wallet <upgrade-authority.json> [--yes]
//   pnpm mainnet list-model --wallet <admin.json> --weights <weights-root.json> [--id 1] [--closed] [--yes]
//   pnpm mainnet list-toy   --wallet <admin.json> [--id 2] [--yes]
//   pnpm mainnet list-demo  --wallet <admin.json> [--id 3] [--yes]      (the live demo's model)
//   pnpm mainnet list-flash --wallet <admin.json> [--id 4] [--yes]      (GLM-4.7-Flash)
//   pnpm mainnet front      --wallet <admin.json> --id 1 --seats <front.json> [--yes]
//   pnpm mainnet seat-mint  --wallet <admin.json> --mint <CA> [--yes]
//   pnpm mainnet params     --wallet <admin.json> [--grace <s>] [--min-deposit <usd>] [--price <usd per 1M calls>] [--yes]
//   pnpm mainnet admin      --wallet <admin.json> --to <pubkey> [--yes]
//   pnpm mainnet accept     --wallet <new-admin.json> [--yes]
//   pnpm mainnet pause      --wallet <admin.json> --id 1 [--yes]     (no new nodes join; tabs and payouts keep working)
//   pnpm mainnet resume     --wallet <admin.json> --id 1 [--yes]
//
// RPC: --rpc or QUORUM_RPC, else the public mainnet endpoint, which is fine for reading and slow for sending.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { USDC_MAINNET } from '../src/brand.ts';
import {
  ACCOUNT, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, bitmapLen, bitsOf, decodeConfig, decodeModel, ins, pda, programId,
  type ConfigAccount, type Params,
} from '../src/chain/program.ts';
import { programError, sendIxs } from '../src/chain/send.ts';
import { loadKeypair } from '../src/keys.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { TOY, expertBlob, expertBytesOf, expertWeights, seatCountOf } from '../src/model/toy.ts';
import { GLM_5_2, type WeightsFile } from '../src/model/glm.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { OLMOE, seatCount } from '../src/real/moe.ts';
import { FLASH_FLOOR, expertOf } from '../src/glm/floor.ts';
import { seatBytes } from '../src/glm/q4.ts';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'status';
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`--${name} is required for ${cmd}`);
  return v;
};
const yes = argv.includes('--yes');
const home = (p: string) => p.replace(/^~(?=$|\/)/, process.env.HOME ?? '~');
const rpc = flag('rpc') ?? process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com';
const conn = new Connection(rpc, 'confirmed');
const PID = programId();
const USDC = new PublicKey(USDC_MAINNET);
const LOCAL_SO = new URL('../../program/target/deploy/quorum.so', import.meta.url);

const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
const sol = (lamports: number) => `${(lamports / LAMPORTS_PER_SOL).toFixed(4)} SOL`;
const tokens = (base: bigint, decimals: number) => (Number(base) / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: decimals });
const wallet = () => loadKeypair(home(need('wallet')));

/** The proposals, before the token exists: amounts assume 6 decimals and a
 * supply of one billion, and `seat-mint` recomputes them from the real mint in the same transaction. */
function launchParams(over: Partial<Params> = {}): Params {
  const T = 1_000_000n;
  return {
    closeGraceSecs: 3_600n,
    minDeposit: 1_000_000n,
    seatUnit: 1_000n * T,
    frontMin: 1_000_000n * T,
    pricePerMCalls: 2_000n,
    tier1Min: 1_000_000n * T,
    tier1Bp: 2_000,
    tier2Min: 10_000_000n * T,
    tier2Bp: 3_500,
    ...over,
  };
}

function printParams(p: Params, decimals = 6) {
  console.log(`  close grace      ${p.closeGraceSecs}s`);
  console.log(`  minimum deposit  ${usd(p.minDeposit)}`);
  console.log(`  price            ${usd(p.pricePerMCalls)} per million expert calls`);
  console.log(`  seat unit        ${tokens(p.seatUnit, decimals)} tokens per seat`);
  console.log(`  front bench min  ${tokens(p.frontMin, decimals)} tokens`);
  console.log(`  holder rate      ${p.tier1Bp / 100}% off from ${tokens(p.tier1Min, decimals)}, ${p.tier2Bp / 100}% off from ${tokens(p.tier2Min, decimals)}`);
}

async function confirmTyped(word: string) {
  if (!process.stdin.isTTY) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = (await rl.question(`  type "${word}" to send: `)).trim();
  rl.close();
  if (typed !== word) throw new Error('not sent');
}

/** Simulate always; send only with --yes. Returns the signature when sent. */
async function run(label: string, ixs: TransactionInstruction[], signer: Keypair): Promise<string | null> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(signer);
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) {
    const logs = sim.value.logs ?? [];
    console.log(`  simulation failed: ${programError({ message: JSON.stringify(sim.value.err), logs })}`);
    for (const l of logs.slice(-6)) console.log(`    ${l}`);
    throw new Error(`${label}: simulation failed, nothing sent`);
  }
  console.log(`  simulation ok (${sim.value.unitsConsumed ?? '?'} compute units)`);
  if (!yes) {
    console.log(`  dry run: add --yes to send ${label}`);
    return null;
  }
  await confirmTyped(cmd);
  const sig = await sendIxs(conn, ixs, [signer]);
  console.log(`  sent ${label}: ${sig}`);
  return sig;
}

type Mint = { program: PublicKey; decimals: number; supply: bigint; mintAuthority: PublicKey | null; freezeAuthority: PublicKey | null };
async function readMint(mint: PublicKey): Promise<Mint | null> {
  const a = await conn.getAccountInfo(mint);
  if (!a || a.data.length < 82) return null;
  if (!a.owner.equals(TOKEN_PROGRAM) && !a.owner.equals(TOKEN_2022_PROGRAM)) return null;
  const d = a.data;
  const opt = (at: number) => (d.readUInt32LE(at) === 1 ? new PublicKey(d.subarray(at + 4, at + 36)) : null);
  return { program: a.owner, decimals: d[44], supply: d.readBigUInt64LE(36), mintAuthority: opt(0), freezeAuthority: opt(46) };
}

/** USDC is checked on chain before it is written anywhere: a wrong constant once blocked a launch elsewhere. */
async function usdcOk(): Promise<boolean> {
  const m = await readMint(USDC);
  const ok = !!m && m.program.equals(TOKEN_PROGRAM) && m.decimals === 6;
  console.log(`USDC ${USDC.toBase58()}: ${ok ? `exists, classic SPL, 6 decimals, supply ${tokens(m!.supply, 6)}` : 'NOT a 6-decimal SPL mint on this cluster'}`);
  return ok;
}

/** sha256 of the deployed program's ELF with trailing zero padding removed, the way verifiers compare builds. */
const elfHash = (b: Uint8Array) => {
  let end = b.length;
  while (end > 0 && b[end - 1] === 0) end--;
  return createHash('sha256').update(b.subarray(0, end)).digest('hex');
};

async function programInfo() {
  const prog = await conn.getAccountInfo(PID);
  if (!prog?.executable) return null;
  const data = await conn.getAccountInfo(pda.programData(PID));
  if (!data) return null;
  const authority = data.data[12] === 1 ? new PublicKey(data.data.subarray(13, 45)) : null;
  return { authority, hash: elfHash(data.data.subarray(45)), lamports: data.lamports };
}

async function readConfig(): Promise<ConfigAccount | null> {
  const a = await conn.getAccountInfo(pda.config(PID));
  return a ? decodeConfig(a.data) : null;
}

async function status() {
  console.log(`RPC ${rpc.replace(/(api[-_]?key=|\/v2\/)[^&/]+/i, '$1…')}`);
  console.log(`program ${PID.toBase58()}`);
  const p = await programInfo();
  if (!p) console.log('  not deployed on this cluster');
  else {
    console.log(`  deployed, program data rent ${sol(p.lamports)}`);
    console.log(`  upgrade authority ${p.authority?.toBase58() ?? 'none (immutable)'}`);
    const local = existsSync(LOCAL_SO) ? elfHash(readFileSync(LOCAL_SO)) : null;
    console.log(`  executable hash ${p.hash}${local ? (local === p.hash ? ' (matches the local build)' : ' (DIFFERENT from the local build)') : ''}`);
  }
  await usdcOk();
  const c = await readConfig();
  if (!c) {
    console.log(p ? 'config: not initialized. Next: init' : 'config: none. Next: deploy the program');
    return;
  }
  console.log(`config ${pda.config(PID).toBase58()}`);
  console.log(`  admin ${c.admin.toBase58()}${c.pendingAdmin.equals(PublicKey.default) ? '' : `, pending ${c.pendingAdmin.toBase58()}`}`);
  console.log(`  settlement ${c.settleMint.equals(USDC) ? 'USDC' : `${c.settleMint.toBase58()} (NOT USDC)`}`);
  const seat = c.seatMint.equals(PublicKey.default) ? null : await readMint(c.seatMint);
  console.log(`  network token ${seat ? `${c.seatMint.toBase58()} (${seat.program.equals(TOKEN_2022_PROGRAM) ? 'Token-2022' : 'SPL'}, ${seat.decimals} decimals)` : 'not set: seats are open to anyone, holder rate off'}`);
  printParams(c, seat?.decimals ?? 6);
  console.log(`  ${c.models} model(s), ${c.nodes} node(s), ${c.tabs} tab(s), ${usd(c.settled)} paid to seats`);
  const models = await conn.getProgramAccounts(PID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(ACCOUNT.Model) } }] });
  for (const { account } of models) {
    const m = decodeModel(account.data);
    console.log(`  model ${m.id} ${m.name}: ${m.seats} of ${(m.layers - m.denseLayers) * m.experts} seats held by ${m.nodes} node(s), front bench ${m.frontCount}, ${m.active ? 'open' : 'paused'}, weights root ${m.weightsRoot.toString('hex').slice(0, 16)}…`);
  }
}

async function init() {
  const w = wallet();
  const p = await programInfo();
  if (!p) throw new Error('the program is not deployed on this cluster');
  if (!p.authority?.equals(w.publicKey)) throw new Error('--wallet is not the upgrade authority; only it can initialize');
  if (await readConfig()) throw new Error('already initialized');
  if (!(await usdcOk())) throw new Error('refusing to initialize without a verified USDC mint');
  const params = launchParams();
  console.log(`init: admin ${w.publicKey.toBase58()}, settlement USDC`);
  printParams(params);
  await run('initialize', [ins.initialize(w.publicKey, USDC, params)], w);
}

async function listModel() {
  const w = wallet();
  const id = Number(flag('id') ?? '1');
  const file = JSON.parse(readFileSync(home(need('weights')), 'utf8')) as WeightsFile;
  const g = GLM_5_2;
  const shapeOk = file.layers === g.layers && file.dense === g.dense && file.experts === g.experts && file.topK === g.topK && file.hidden === g.hidden;
  if (!shapeOk) throw new Error(`${need('weights')} is not GLM-5.2's shape (${file.layers}/${file.dense}/${file.experts}/${file.topK}/${file.hidden})`);
  if (file.leaves !== g.seats || !/^[0-9a-f]{64}$/.test(file.root)) throw new Error('the weights file needs a root over all 19,200 experts');
  const prints = readFileSync(new URL('../../web/public/glm-5.2.prints', import.meta.url));
  const folded = merkleRoot(Array.from({ length: prints.length / 32 }, (_, i) => prints.subarray(i * 32, i * 32 + 32)));
  if (prints.length !== g.seats * 32 || folded.toString('hex') !== file.root) throw new Error('the list of prints the site serves does not add up to the root in the weights file');
  console.log(`list-model ${id}: ${g.name}, ${g.seats} seats, ${file.expertBytes.toLocaleString('en-US')} bytes per expert, root ${file.root}`);
  await listKept(w, {
    id, name: g.name, weightsRoot: Buffer.from(file.root, 'hex'), layers: g.layers, denseLayers: g.dense, experts: g.experts, topK: g.topK, hidden: g.hidden, expertBytes: file.expertBytes,
  }, argv.includes('--closed'));
}

async function listToy() {
  const w = wallet();
  const id = Number(flag('id') ?? '2');
  const leaves = [...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s))));
  const root = merkleRoot(leaves);
  console.log(`list-toy ${id}: ${TOY.name}, ${seatCountOf(TOY)} seats, root ${root.toString('hex')}`);
  await run('create_model', [ins.createModel(w.publicKey, {
    id, name: TOY.name, weightsRoot: root, layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY),
  })], w);
}

/** The live demo's model. Its root is the one the demo publishes, and the list of prints the site serves has to add up to it. */
async function listDemo() {
  const w = wallet(), id = Number(flag('id') ?? '3'), c = OLMOE, read = (path: string) => readFileSync(new URL(path, import.meta.url));
  const prints = read('../../web/public/olmoe.prints'), root = merkleRoot(Array.from({ length: prints.length / 32 }, (_, i) => prints.subarray(i * 32, i * 32 + 32)));
  const shown = (JSON.parse(read('../proof/reference.json').toString()) as { weightsRoot: string }).weightsRoot;
  if (prints.length !== seatCount(c) * 32 || root.toString('hex') !== shown) throw new Error('the list of prints does not add up to the root the demo shows');
  console.log(`list-demo ${id}: ${c.name}, ${seatCount(c)} seats, ${moeSeatBytes(c).toLocaleString('en-US')} bytes per expert, root ${shown}`);
  await listKept(w, { id, name: c.name, weightsRoot: root, layers: c.layers, denseLayers: 0, experts: c.experts, topK: c.topK, hidden: c.hidden, expertBytes: moeSeatBytes(c) });
}

/** GLM-4.7-Flash: the prints the site serves have to add up to the root in docs/glm-flash, and its shape is the one the floor computes. */
async function listFlash() {
  const w = wallet(), id = Number(flag('id') ?? '4'), f = FLASH_FLOOR, seats = (f.layers - f.dense) * f.experts, read = (path: string) => readFileSync(new URL(path, import.meta.url));
  const file = JSON.parse(read('../../docs/glm-flash/weights-root.json').toString()) as WeightsFile, prints = read('../../web/public/glm-4.7-flash.prints');
  const root = merkleRoot(Array.from({ length: prints.length / 32 }, (_, i) => prints.subarray(i * 32, i * 32 + 32)));
  if (prints.length !== seats * 32 || file.leaves !== seats || root.toString('hex') !== file.root) throw new Error('the list of prints does not add up to the root in docs/glm-flash');
  if (file.layers !== f.layers || file.dense !== f.dense || file.experts !== f.experts || file.topK !== f.called || file.hidden !== f.hidden || file.expertBytes !== seatBytes(expertOf(f))) throw new Error('docs/glm-flash does not describe the model the floor computes');
  console.log(`list-flash ${id}: ${file.model}, ${seats.toLocaleString('en-US')} seats, ${file.expertBytes.toLocaleString('en-US')} bytes per expert, root ${file.root}`);
  await listKept(w, { id, name: file.model, weightsRoot: root, layers: f.layers, denseLayers: f.dense, experts: f.experts, topK: f.called, hidden: f.hidden, expertBytes: file.expertBytes });
}

/** Says what the listing costs before it is sent. `closed` lists it and stops new nodes in the same transaction, so nobody can pay for a seat no floor is calling yet. */
async function listKept(w: Keypair, model: Parameters<typeof ins.createModel>[1], closed = false) {
  const ixs = [ins.createModel(w.publicKey, model), ...(closed ? [ins.setModelActive(w.publicKey, model.id, false)] : [])];
  const before = await conn.getBalance(w.publicKey);
  const tx = new Transaction({ feePayer: w.publicKey, recentBlockhash: (await conn.getLatestBlockhash('confirmed')).blockhash }).add(...ixs), sim = await conn.simulateTransaction(tx.compileMessage(), undefined, [w.publicKey]);
  const left = sim.value.accounts?.[0]?.lamports;
  if (left) console.log(`  costs ${sol(before - left)} (rent and fee) of ${sol(before)}`);
  console.log(closed ? '  listed closed: no new nodes until `resume`' : '  listed open: anyone can register a node right away');
  await run('create_model', ixs, w);
}

/** front.json: { "model": "GLM-5.2", "seats": [seat numbers] }, from a measured routing run over a public prompt set. */
async function front() {
  const w = wallet();
  const id = Number(need('id'));
  const acc = await conn.getAccountInfo(pda.model(id, PID));
  if (!acc) throw new Error(`model ${id} is not listed`);
  const m = decodeModel(acc.data);
  const seatsTotal = (m.layers - m.denseLayers) * m.experts;
  const file = JSON.parse(readFileSync(home(need('seats')), 'utf8')) as { model: string; seats: number[] };
  if (file.model !== m.name) throw new Error(`front file is for ${file.model}, model ${id} is ${m.name}`);
  if (file.seats.some((s) => !Number.isInteger(s) || s < 0 || s >= seatsTotal)) throw new Error('a front seat is out of range');
  const bits = bitsOf(file.seats, bitmapLen(seatsTotal));
  console.log(`front ${id}: ${new Set(file.seats).size} seats on the front bench of ${m.name}`);
  const SLICE = 800;
  for (let off = 0; off < bits.length; off += SLICE) {
    await run(`set_front ${off}`, [ins.setFront(w.publicKey, id, off, bits.subarray(off, off + SLICE))], w);
  }
}

/** The network token, set once, with the holder thresholds recomputed from its real decimals and supply in the
 * same transaction, so there is no moment where seat sizes assume the wrong decimals. */
async function seatMint() {
  const w = wallet();
  const mintKey = new PublicKey(need('mint'));
  const c = await readConfig();
  if (!c) throw new Error('not initialized');
  if (!c.seatMint.equals(PublicKey.default)) throw new Error(`the network token is already set to ${c.seatMint.toBase58()}`);
  const m = await readMint(mintKey);
  if (!m) throw new Error(`${mintKey.toBase58()} is not a token mint on this cluster`);
  if (m.supply === 0n) throw new Error('that mint has no supply');
  const unit = 10n ** BigInt(m.decimals);
  const seatTokens = BigInt(flag('seat-tokens') ?? '1000');
  const p = launchParams({
    closeGraceSecs: c.closeGraceSecs, minDeposit: c.minDeposit, pricePerMCalls: c.pricePerMCalls,
    seatUnit: seatTokens * unit, frontMin: m.supply / 1_000n, tier1Min: m.supply / 1_000n, tier1Bp: 2_000, tier2Min: m.supply / 100n, tier2Bp: 3_500,
  });
  if (p.frontMin < p.seatUnit) p.frontMin = p.seatUnit;
  console.log(`seat-mint ${mintKey.toBase58()}: ${m.program.equals(TOKEN_2022_PROGRAM) ? 'Token-2022' : 'SPL'}, ${m.decimals} decimals, supply ${tokens(m.supply, m.decimals)}`);
  console.log(`  mint authority ${m.mintAuthority ? m.mintAuthority.toBase58() : 'none'}, freeze authority ${m.freezeAuthority ? m.freezeAuthority.toBase58() : 'none'}`);
  const all = 19_200n * p.seatUnit;
  console.log(`  every GLM-5.2 seat filled would need ${tokens(all, m.decimals)} tokens, ${(Number((all * 10_000n) / m.supply) / 100).toFixed(2)}% of supply`);
  printParams(p, m.decimals);
  await run('set_seat_mint + set_params', [ins.setSeatMint(w.publicKey, mintKey), ins.setParams(w.publicKey, p)], w);
}

async function params() {
  const w = wallet();
  const c = await readConfig();
  if (!c) throw new Error('not initialized');
  const p: Params = { ...c };
  if (flag('grace')) p.closeGraceSecs = BigInt(flag('grace')!);
  if (flag('min-deposit')) p.minDeposit = BigInt(Math.round(Number(flag('min-deposit')) * 1e6));
  if (flag('price')) p.pricePerMCalls = BigInt(Math.round(Number(flag('price')) * 1e6));
  const seat = c.seatMint.equals(PublicKey.default) ? null : await readMint(c.seatMint);
  console.log('params:');
  printParams(p, seat?.decimals ?? 6);
  await run('set_params', [ins.setParams(w.publicKey, p)], w);
}

async function admin() {
  const w = wallet();
  const to = new PublicKey(need('to'));
  console.log(`admin: propose ${to.toBase58()}; it becomes admin when that wallet runs accept`);
  await run('propose_admin', [ins.proposeAdmin(w.publicKey, to)], w);
}

async function accept() {
  const w = wallet();
  console.log(`accept: ${w.publicKey.toBase58()} takes over as admin`);
  await run('accept_admin', [ins.acceptAdmin(w.publicKey)], w);
}

async function setActive(active: boolean) {
  const w = wallet();
  const id = Number(need('id'));
  const acc = await conn.getAccountInfo(pda.model(id, PID));
  if (!acc) throw new Error(`model ${id} is not listed`);
  const m = decodeModel(acc.data);
  if (m.active === active) throw new Error(`model ${id} is already ${active ? 'open' : 'paused'}`);
  console.log(`${active ? 'resume' : 'pause'} model ${id} (${m.name}): ${active ? 'new nodes can join again' : 'no new nodes join; registered seats keep serving and getting paid'}`);
  await run('set_model_active', [ins.setModelActive(w.publicKey, id, active)], w);
}

const commands: Record<string, () => Promise<void>> = {
  status, init, 'list-model': listModel, 'list-toy': listToy, 'list-demo': listDemo, 'list-flash': listFlash, front, 'seat-mint': seatMint, params, admin, accept,
  pause: () => setActive(false), resume: () => setActive(true),
};

try {
  const fn = commands[cmd];
  if (!fn) throw new Error(`unknown command ${cmd}; one of ${Object.keys(commands).join(', ')}`);
  await fn();
} catch (err) {
  console.error(`✗ ${(err as Error).message}`);
  process.exit(1);
}
