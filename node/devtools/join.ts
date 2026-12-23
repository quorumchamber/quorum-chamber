// Claiming from a browser wallet, end to end on a local validator (127.0.0.1 only): `quorum join` waits in a terminal, the
// real site is opened at the link it prints, a stand-in wallet signs what the page hands it, and the terminal has to start
// serving the seats by itself.
//
//   (cd ../web && npx next dev -p 3941)      then      npx tsx devtools/join.ts [shots dir]
//
// Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { hasBit } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { Relay } from '../src/relay/relay.ts';
import { joinTerminal, localRpc, standIn, testChain, typed, until } from './testchain.ts';

const SITE = process.env.SITE ?? 'http://localhost:3941';
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(`${homedir()}/git/still/devtools/`)('playwright');

async function main() {
  const { conn, holder: fund, stop } = await testChain(), holder = await fund(1, 24_500n), home = mkdtempSync(join(tmpdir(), 'quorum-home-'));
  const relay = new Relay(), relayUrl = await relay.listen(), terminal = () => joinTerminal(home, relayUrl);
  const first = terminal();
  await until('a link', () => first.said().includes('waiting for the claim'));
  const link = first.said().match(/https:\/\/quorumchamber\.com(\/seat\/\?node=\w+#claim)/)![1];

  const browser = await chromium.launch(), errors: string[] = [];
  let refuse = true, asked = 0;
  const open = async (width: number, height: number, wallet: boolean) => {
    const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' })).newPage();
    page.on('pageerror', (e: Error) => errors.push(e.message));
    page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
    await localRpc(page);
    if (wallet) await standIn(page, conn, holder, 'Test wallet', () => { asked++; if (refuse) throw new Error('User rejected the request.'); });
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
  assert.equal(await typed(home, 'seats'), 'this machine holds no seats of toy-moe-80 yet: quorum join');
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
  // Its seats are found by the machine's own key: this home has no wallet file at all.
  const seats = await typed(home, 'seats');
  assert.match(seats, new RegExp(holder.publicKey.toBase58()));
  assert.match(seats, /24/);
  console.log(`$ quorum seats\n${seats}\n`);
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

  // A wallet that can pay for the seats but not for the node key's fee money as well: it still gets them, with one signature.
  const lean = await fund(0.006, 9_000n), key = Keypair.generate().publicKey;
  const small = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })).newPage();
  await localRpc(small);
  await standIn(small, conn, lean, 'Lean wallet', () => {});
  await small.goto(`${SITE}/seat/?node=${key.toBase58()}#claim`);
  await small.getByRole('button', { name: 'Lean wallet' }).click();
  await small.getByText(/^Costs /).waitFor();
  const lessSaid = (await small.getByText(/^Costs /).textContent())!;
  assert.match(lessSaid, /0\.00\d+ of it left with your machine’s key.*Send that key about 0\.005 SOL before its first payout\.$/);
  await shot(small, 'phone-lean');
  await small.getByRole('button', { name: 'Claim 8 seats' }).click();
  await small.getByText('8 seats are yours.').waitFor({ timeout: 60_000 });
  const gave = await conn.getBalance(key);
  assert.equal(lessSaid.match(/, ([\d.]+) of it left/)![1], String(+(gave / 1e9).toFixed(4)), 'the key got what the page said');
  console.log(`with 0.006 SOL: ${lessSaid}`);
  assert.deepEqual(errors, []);
  console.log(`$ quorum join   (after a restart)\n${again.said().trim()}\n\nthe wallet was asked ${asked} times · pictures in ${shots}`);
  await browser.close();
  stop();
  await relay.close?.();
  rmSync(home, { recursive: true, force: true });
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
