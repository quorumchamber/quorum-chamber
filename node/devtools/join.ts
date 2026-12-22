// Claiming from a browser wallet, end to end on a local validator (127.0.0.1 only): `quorum join` waits in a terminal, the
// real site is opened at the link it prints, a stand-in wallet signs what the page hands it, and the terminal has to start
// serving the seats by itself.
//
//   (cd ../web && npx next dev -p 3941)      then      npx tsx devtools/join.ts [shots dir]
//
// The stand-in speaks the Wallet Standard, as Phantom does. Playwright is read from ~/git/still/devtools.
import { spawn, type ChildProcess } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, MintLayout, mintTo, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { hasBit, ins, programId } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { Relay } from '../src/relay/relay.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { TOY, expertBlob, expertBytesOf, expertWeights, seatCountOf } from '../src/model/toy.ts';
import launch from '../../web/src/lib/launch.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..');
const RPC = 'http://127.0.0.1:28899', SITE = process.env.SITE ?? 'http://127.0.0.1:3941', U = 1_000_000n;
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(`${homedir()}/git/still/devtools/`)('playwright');

async function main() {
  const admin = Keypair.generate(), holder = Keypair.generate(), home = mkdtempSync(join(tmpdir(), 'quorum-home-')), ledger = mkdtempSync(join(tmpdir(), 'quorum-ledger-'));
  const running: ChildProcess[] = [], stop = () => running.forEach((p) => p.kill('SIGTERM'));
  process.on('exit', stop);

  // The site knows the token by its mainnet address, so a stand-in mint is put at that address before the chain starts.
  const mint = new PublicKey(launch.mint!), data = Buffer.alloc(MintLayout.span);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: admin.publicKey, supply: 0n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, data);
  writeFileSync(join(home, 'mint.json'), JSON.stringify({ pubkey: launch.mint, account: { lamports: 1_461_600, data: [data.toString('base64'), 'base64'], owner: TOKEN_PROGRAM_ID.toBase58(), executable: false, rentEpoch: 0, space: data.length } }));
  running.push(spawn(join(homedir(), '.local/share/solana/install/active_release/bin/solana-test-validator'), ['--reset', '--quiet', '--ledger', ledger, '--bind-address', '127.0.0.1', '--rpc-port', '28899', '--faucet-port', '29900', '--gossip-port', '28000', '--dynamic-port-range', '28001-28100',
    '--account', launch.mint!, join(home, 'mint.json'), '--upgradeable-program', programId().toBase58(), join(root, 'program/target/deploy/quorum.so'), admin.publicKey.toBase58()], { stdio: 'ignore' }));
  const conn = new Connection(RPC, 'confirmed');
  for (let i = 0; ; i++) {
    try { await conn.getLatestBlockhash(); break; } catch { if (i > 120) throw new Error('local validator did not start'); await new Promise((r) => setTimeout(r, 500)); }
  }
  const air = async (k: PublicKey, sol: number) => conn.confirmTransaction(await conn.requestAirdrop(k, sol * LAMPORTS_PER_SOL), 'confirmed');
  await air(admin.publicKey, 100);
  await air(holder.publicKey, 1);
  const usdc = await createMint(conn, admin, admin.publicKey, null, 6);
  await sendIxs(conn, [ins.initialize(admin.publicKey, usdc, { closeGraceSecs: 600n, minDeposit: U / 10n, seatUnit: 1_000n * U, frontMin: 1_000_000n * U, pricePerMCalls: 2_000n * U, tier1Min: 1_000_000n * U, tier1Bp: 2_000, tier2Min: 10_000_000n * U, tier2Bp: 3_500 })], [admin]);
  const weightsRoot = merkleRoot([...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s)))));
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: 2, name: TOY.name, weightsRoot, layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY) })], [admin]);
  await sendIxs(conn, [ins.setSeatMint(admin.publicKey, mint)], [admin]);
  await mintTo(conn, admin, mint, (await getOrCreateAssociatedTokenAccount(conn, admin, mint, holder.publicKey)).address, admin, 24_500n * U);

  const relay = new Relay(), relayUrl = await relay.listen();
  const terminal = (): { p: ChildProcess; said: () => string } => {
    const p = spawn(join(here, '../node_modules/.bin/tsx'), [join(here, '../src/cli.ts'), 'join', '--relay', relayUrl, '--every', '2'], { env: { ...process.env, HOME: home, QUORUM_RPC: RPC, QUORUM_HOME: join(home, '.quorum') } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    running.push(p);
    return { p, said: () => out };
  };
  const until = async (what: string, ok: () => boolean, secs = 40) => {
    for (let i = 0; !ok(); i++) { if (i > secs * 4) throw new Error(`never saw: ${what}`); await new Promise((r) => setTimeout(r, 250)); }
  };
  const first = terminal();
  await until('a link', () => first.said().includes('waiting for the claim'));
  const link = first.said().match(/https:\/\/quorumchamber\.com(\/seat\/\?node=\w+#claim)/)![1];

  const browser = await chromium.launch(), errors: string[] = [];
  let refuse = true, asked = 0;
  const open = async (width: number, height: number, wallet: boolean) => {
    const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' })).newPage();
    page.on('pageerror', (e: Error) => errors.push(e.message));
    page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
    // The page asks the public RPC; here that name answers from the local chain.
    await page.route('https://solana-rpc.publicnode.com/**', async (r: { request(): { postData(): string | null }; fulfill(o: object): Promise<void> }) => {
      const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: r.request().postData() ?? '' });
      await r.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    if (wallet) {
      await page.exposeFunction('standInSign', async (bytes: number[]) => {
        asked++;
        if (refuse) throw new Error('User rejected the request.');
        const tx = Transaction.from(Uint8Array.from(bytes));
        tx.partialSign(holder);
        const sig = await conn.sendRawTransaction(tx.serialize());
        return [...Buffer.from((await import('bs58')).default.decode(sig))];
      });
      await page.addInitScript('globalThis.__name = (f) => f'); // tsx names its functions with a helper the page lacks
      await page.addInitScript(({ address, key }: { address: string; key: number[] }) => {
        const account = { address, publicKey: Uint8Array.from(key), chains: ['solana:mainnet'], features: ['solana:signAndSendTransaction'] };
        const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" rx="5" fill="#8b93a7"/></svg>')}`;
        const w = {
          version: '1.0.0', name: 'Test wallet', icon, chains: ['solana:mainnet'], accounts: [],
          features: {
            'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account] }) },
            'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: async ({ transaction }: { transaction: Uint8Array }) => [{ signature: Uint8Array.from(await (window as never as { standInSign(b: number[]): Promise<number[]> }).standInSign([...transaction])) }] },
          },
        };
        const announce = (api: { register(x: unknown): void }) => api.register(w);
        window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: announce }));
        window.addEventListener('wallet-standard:app-ready', (e) => announce((e as CustomEvent).detail));
      }, { address: holder.publicKey.toBase58(), key: [...holder.publicKey.toBytes()] });
    }
    await page.goto(`${SITE}${link}`);
    await page.locator('#claim').waitFor();
    return page;
  };
  const shot = async (page: { locator(s: string): { screenshot(o: object): Promise<void> }; waitForTimeout(ms: number): Promise<void> }, name: string) => { await page.waitForTimeout(600); await page.locator('#claim').screenshot({ path: join(shots, `${name}.png`) }); };

  const bare = await open(390, 844, false);
  await bare.getByText('No Solana wallet in this browser').waitFor();
  await shot(bare, 'phone-no-wallet');

  const page = await open(1440, 900, true);
  await shot(page, 'desk-1-start');
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await page.getByText(/^Costs /).waitFor();
  await shot(page, 'desk-2-ready');
  const said = await page.getByText(/^Costs /).textContent(), before = await conn.getBalance(holder.publicKey);
  await page.getByRole('button', { name: 'Claim 8 seats' }).click();
  await page.getByText('You declined it, so nothing was sent.').waitFor();
  assert.equal(await conn.getBalance(holder.publicKey), before, 'a refusal costs nothing');
  await shot(page, 'desk-3-declined');
  refuse = false;
  await page.locator('#claim-count').fill('24');
  await page.getByText(/^Costs /).waitFor();
  await page.getByRole('button', { name: 'Claim 24 seats' }).click();
  await page.getByText('24 seats are yours.').waitFor({ timeout: 60_000 });
  await shot(page, 'desk-4-done');
  const spent = (before - (await conn.getBalance(holder.publicKey))) / 1e9;
  assert.equal(said!.match(/Costs ([\d.]+) SOL/)![1], spent.toFixed(4), 'the page named a different cost than the wallet paid');

  await until('attached', () => first.said().includes('attached'));
  assert.match(first.said(), new RegExp(`claimed: 24 seats held by ${holder.publicKey.toBase58()}`));
  assert.match(first.said(), /serving 24 seats/);
  const node = (await new ChainReader(conn).nodes(2)).find((x) => x.node.authority.equals(holder.publicKey))!.node;
  assert.equal([...Array(80).keys()].filter((i) => hasBit(node.seats, i)).length, 24);
  assert.equal(await conn.getBalance(node.nodeKey), 0.01 * LAMPORTS_PER_SOL, 'the machine has its fee money');
  console.log(`$ quorum join\n${first.said().trim()}\n\n${said}\nthe wallet paid ${spent} SOL`);

  // A restart goes straight back to serving, and a second visit offers the seats it already has.
  first.p.kill('SIGTERM');
  const again = terminal();
  await until('serving again', () => again.said().includes('attached'));
  assert.doesNotMatch(again.said(), /waiting for the claim/);
  const phone = await open(390, 844, true);
  await phone.getByRole('button', { name: 'Test wallet' }).click();
  await phone.getByRole('button', { name: 'Already yours' }).waitFor();
  await phone.locator('#claim-count').fill('10');
  await phone.getByText('This wallet already holds seats').waitFor();
  await phone.getByText(/^Costs /).waitFor();
  assert.match((await phone.getByText(/^Costs /).textContent())!, /^Costs under 0\.0001 SOL once\.$/, 'the machine is not given fee money twice');
  await shot(phone, 'phone-again');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'nothing is wider than the phone');
  assert.deepEqual(errors, []);
  console.log(`$ quorum join   (after a restart)\n${again.said().trim()}\n\nthe wallet was asked ${asked} times · pictures in ${shots}`);
  await browser.close();
  stop();
  await relay.close?.();
  [home, ledger].forEach((d) => rmSync(d, { recursive: true, force: true }));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
