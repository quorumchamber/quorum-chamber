// A Quorum of its own on a local validator (127.0.0.1 only), and a browser wallet to go with it: what `devtools/join.ts`
// tests with and what the film of it is recorded on. The stand-in wallet speaks the Wallet Standard, as Phantom does.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, MintLayout, mintTo, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import { WebSocket } from 'ws';
import { ins, pda, programId } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { callCounts, resumeCalls, type CallCounts } from '../src/floor/carry.ts';
import { Swarm, discover, type SwarmEvent } from '../src/floor/swarm.ts';
import { signer } from '../src/keys.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { TOY, encode, expertBlob, expertBytesOf, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf } from '../src/model/toy.ts';
import { RELAY_URL } from '../src/relay/relay.ts';
import launch from '../../web/src/lib/launch.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url)), U = 1_000_000n;
export const RPC = 'http://127.0.0.1:28899';

export async function until(what: string, ok: () => boolean, secs = 40) {
  for (let i = 0; !ok(); i++) { if (i > secs * 4) throw new Error(`never saw: ${what}`); await new Promise((r) => setTimeout(r, 250)); }
}

/** The toy chamber on a fresh chain, with the network token at the address the site knows it by. A call costs 1,000 times what it does on mainnet unless told otherwise, so that a short answer is worth paying out. */
export async function testChain(dollarsPerMCalls = 2_000n) {
  const admin = Keypair.generate(), dir = mkdtempSync(join(tmpdir(), 'quorum-chain-')), running: ChildProcess[] = [];
  const stop = () => { running.forEach((p) => p.kill('SIGTERM')); rmSync(dir, { recursive: true, force: true }); };
  process.on('exit', stop);
  const mint = new PublicKey(launch.mint!), data = Buffer.alloc(MintLayout.span);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: admin.publicKey, supply: 0n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, data);
  writeFileSync(join(dir, 'mint.json'), JSON.stringify({ pubkey: launch.mint, account: { lamports: 1_461_600, data: [data.toString('base64'), 'base64'], owner: TOKEN_PROGRAM_ID.toBase58(), executable: false, rentEpoch: 0, space: data.length } }));
  running.push(spawn(join(homedir(), '.local/share/solana/install/active_release/bin/solana-test-validator'), ['--reset', '--quiet', '--ledger', join(dir, 'ledger'), '--bind-address', '127.0.0.1', '--rpc-port', '28899', '--faucet-port', '29900', '--gossip-port', '28000', '--dynamic-port-range', '28001-28100',
    '--account', launch.mint!, join(dir, 'mint.json'), '--upgradeable-program', programId().toBase58(), join(here, '../../program/target/deploy/quorum.so'), admin.publicKey.toBase58()], { stdio: 'ignore' }));
  const conn = new Connection(RPC, 'confirmed');
  for (let i = 0; ; i++) {
    try { await conn.getLatestBlockhash(); break; } catch { if (i > 120) throw new Error('local validator did not start'); await new Promise((r) => setTimeout(r, 500)); }
  }
  const air = async (k: PublicKey, sol: number) => conn.confirmTransaction(await conn.requestAirdrop(k, sol * LAMPORTS_PER_SOL), 'confirmed');
  await air(admin.publicKey, 100);
  const usdc = await createMint(conn, admin, admin.publicKey, null, 6);
  await sendIxs(conn, [ins.initialize(admin.publicKey, usdc, { closeGraceSecs: 600n, minDeposit: U / 10n, seatUnit: 1_000n * U, frontMin: 1_000_000n * U, pricePerMCalls: dollarsPerMCalls * U, tier1Min: 1_000_000n * U, tier1Bp: 2_000, tier2Min: 10_000_000n * U, tier2Bp: 3_500 })], [admin]);
  const weightsRoot = merkleRoot([...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s)))));
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: 2, name: TOY.name, weightsRoot, layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY) })], [admin]);
  await sendIxs(conn, [ins.setSeatMint(admin.publicKey, mint)], [admin]);
  /** A wallet with SOL and whole network tokens. */
  const holder = async (sol: number, tokens: bigint) => {
    const key = Keypair.generate();
    await air(key.publicKey, sol);
    await mintTo(conn, admin, mint, (await getOrCreateAssociatedTokenAccount(conn, admin, mint, key.publicKey)).address, admin, tokens * U);
    return key;
  };
  /** Gives a wallet whole USDC to ask with. */
  const pay = async (to: PublicKey, dollars: bigint) => { await mintTo(conn, admin, usdc, (await getOrCreateAssociatedTokenAccount(conn, admin, usdc, to)).address, admin, dollars * U); };
  return { conn, admin, holder, pay, usdc, stop };
}

/** `quorum join` in a terminal of its own, with an empty home. QUORUM_BIN names an installed one to run instead of the source. */
export function joinTerminal(home: string, relay: string, ...more: string[]) {
  const bin = process.env.QUORUM_BIN, args = ['join', '--relay', relay, '--every', '2', ...more];
  const p = spawn(bin ?? join(here, '../node_modules/.bin/tsx'), bin ? args : [join(here, '../src/cli.ts'), ...args], { env: { ...process.env, HOME: home, QUORUM_RPC: RPC, QUORUM_HOME: join(home, '.quorum') } });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  process.on('exit', () => p.kill('SIGTERM'));
  return { p, said: () => out };
}

/** One command typed in that same home, and what it printed. */
export const typed = (home: string, ...args: string[]) =>
  promisify(execFile)(join(here, '../node_modules/.bin/tsx'), [join(here, '../src/cli.ts'), ...args], { env: { ...process.env, HOME: home, QUORUM_RPC: RPC, QUORUM_HOME: join(home, '.quorum') } }).then((r) => r.stdout.trim());

/** Somebody opens a tab for 3 USDC and asks the toy model through whoever holds its seats. Every answer has to have the bits one machine alone gives. */
export async function asking(conn: Connection, usdc: PublicKey, asker: Keypair, relayUrl: string) {
  const reader = new ChainReader(conn), cfg = await reader.config(), id = 7n, session = Keypair.generate(), tab = pda.tab(asker.publicKey, id);
  await sendIxs(conn, [ins.openTab(asker.publicKey, usdc, id, 3n * U, session.publicKey)], [asker]);
  let counts: CallCounts | undefined;
  return async (prompt: string, words: number) => {
    const events: SwarmEvent[] = [], replicas = (await discover(reader, 2)).map((r) => ({ ...r, endpoint: r.endpoint.replace(RELAY_URL, relayUrl) }));
    if (replicas.length !== 1) throw new Error(`${replicas.length} machines hold the seats, not one`);
    const swarm = new Swarm({ shape: TOY, floor: floorWeights(TOY), tab, sign: signer(session.secretKey), pricePerMCalls: cfg.pricePerMCalls, rateBp: 0, creditMicro: 20_000n, replicas, crossCheck: 1, probation: 3, fetchExpert: async (s) => expertWeights(TOY, s), onEvent: (e) => events.push(e) });
    resumeCalls(replicas, counts, (r) => swarm.owed(r));
    const before = replicas[0].calls, alone = await generate(floorWeights(TOY), encode(prompt), words, localExperts(TOY)), at = Date.now(), split = await swarm.generate(encode(prompt), words), ms = Date.now() - at;
    if (fingerprint(split.traces) !== fingerprint(alone.traces)) throw new Error('the seats did not give the bits one machine gives');
    if (events.some((e) => e.kind === 'caught')) throw new Error('an honest seat was called a liar');
    await swarm.settle();
    counts = callCounts(replicas, counts);
    console.log(`"${prompt}": ${replicas[0].calls - before} calls answered in ${ms} ms`);
    return { calls: replicas[0].calls - before, ms };
  };
}

type Side = { send(m: string | Buffer): void; onMessage(f: (m: string | Buffer) => void): void; onClose(f: () => void): void; close(): Promise<void> };
type Page = {
  route(url: string, f: (r: { request(): { url(): string; postData(): string | null }; fulfill(o: object): Promise<void> }) => Promise<void>): Promise<void>;
  routeWebSocket(url: string, f: (ws: Side) => void): Promise<void>;
  exposeFunction(name: string, f: (bytes: number[]) => Promise<number[]>): Promise<void>;
  addInitScript(f: unknown, arg?: unknown): Promise<void>;
};

/** The page asks the public RPC; here that name answers from the local chain. */
export const localRpc = (page: Page) => page.route('https://solana-rpc.publicnode.com/**', async (r) => {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: r.request().postData() ?? '' });
  await r.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
});

/** The public relay's name answers from the local one, for calls and for the open connection. */
export async function localRelay(page: Page, relayUrl: string) {
  await page.route(`${RELAY_URL}/**`, async (r) => { const u = new URL(r.request().url()), res = await fetch(`${relayUrl}${u.pathname}${u.search}`); await r.fulfill({ status: res.status, body: Buffer.from(await res.arrayBuffer()) }); });
  await page.routeWebSocket(`${RELAY_URL.replace('https', 'wss')}/v1/attach`, (ws) => {
    const up = new WebSocket(`${relayUrl.replace('http', 'ws')}/v1/attach`), early: (string | Buffer)[] = [];
    up.on('message', (d, binary) => ws.send(binary ? (d as Buffer) : d.toString()));
    up.on('open', () => early.splice(0).forEach((m) => up.send(m)));
    up.on('close', () => void ws.close().catch(() => {}));
    ws.onMessage((m) => (up.readyState === WebSocket.OPEN ? up.send(m) : early.push(m)));
    ws.onClose(() => up.close());
  });
}

/** Puts a wallet in the page. `before` runs when it is asked to sign, and may refuse by throwing. */
export async function standIn(page: Page, conn: Connection, key: Keypair, name: string, before: () => Promise<void> | void) {
  await page.exposeFunction('standInSign', async (bytes) => {
    await before();
    const tx = Transaction.from(Uint8Array.from(bytes));
    tx.partialSign(key);
    return [...bs58.decode(await conn.sendRawTransaction(tx.serialize()))];
  });
  await page.exposeFunction('standInSignOnly', async (bytes) => {
    await before();
    const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes));
    tx.sign([key]);
    return [...tx.serialize()];
  });
  await page.addInitScript('globalThis.__name = (f) => f'); // tsx names its functions with a helper the page lacks
  await page.addInitScript(({ address, key, name }: { address: string; key: number[]; name: string }) => {
    const account = { address, publicKey: Uint8Array.from(key), chains: ['solana:mainnet'], features: ['solana:signAndSendTransaction', 'solana:signTransaction'] };
    const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" rx="5" fill="#8b93a7"/></svg>')}`;
    const w = {
      version: '1.0.0', name, icon, chains: ['solana:mainnet'], accounts: [],
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account] }) },
        'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: async ({ transaction }: { transaction: Uint8Array }) => [{ signature: Uint8Array.from(await (window as never as { standInSign(b: number[]): Promise<number[]> }).standInSign([...transaction])) }] },
        'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: async ({ transaction }: { transaction: Uint8Array }) => [{ signedTransaction: Uint8Array.from(await (window as never as { standInSignOnly(b: number[]): Promise<number[]> }).standInSignOnly([...transaction])) }] },
      },
    };
    const announce = (api: { register(x: unknown): void }) => api.register(w);
    window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: announce }));
    window.addEventListener('wallet-standard:app-ready', (e) => announce((e as CustomEvent).detail));
  }, { address: key.publicKey.toBase58(), key: [...key.publicKey.toBytes()], name });
}
