// Buys one answer on the live site at /settle/ with a wallet on this machine, the way a visitor would: ask, wait for the sealed
// answer, open it for a cent, and read on mainnet where the cent went. Spends 1 cent of that wallet's USDC; the till pays the fee.
//
//   npx tsx devtools/settle-live.ts <wallet.json> <folder for pictures> ["question"]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { standIn } from './testchain.ts';

const [file, dir = '.', question = 'In two sentences, why is the sky blue?'] = process.argv.slice(2);
if (!file) throw new Error('name a wallet file');
const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, 'utf8')))), site = process.env.SITE ?? 'https://quorumchamber.com';
const conn = new Connection('https://api.mainnet-beta.solana.com', 'confirmed'), USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const money = async (to: PublicKey) => Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, to), 'confirmed')).value.amount);
const status = async () => (await (await fetch('https://quorum-floor.onrender.com/v1/status')).json()).till;
const { default: pw } = await import(join(homedir(), 'git/still/devtools/node_modules/playwright/index.js'));
const b = await pw.chromium.launch();
try {
  const till = await status(), shop = new PublicKey(till.payTo), was = { me: await money(key.publicKey), shop: await money(shop) };
  const page = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(), trouble: string[] = [];
  page.on('console', (m: any) => { if (m.type() === 'error' && !/402|favicon|404/.test(m.text())) trouble.push(m.text()); });
  page.on('pageerror', (e: Error) => trouble.push(e.message));
  await standIn(page, conn, key, 'Phantom', () => {});
  await page.goto(`${site}/settle/`, { waitUntil: 'networkidle' });
  await page.getByLabel('Your question').fill(question);
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await page.getByText('It opens for a cent').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(dir, 'live-sealed.png') });
  const t0 = Date.now();
  await page.getByRole('button', { name: /Open it for 1¢/ }).click();
  await page.getByText('sealed before you paid').waitFor({ timeout: 120_000 });
  const ms = Date.now() - t0;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(dir, 'live-open.png') });
  await page.screenshot({ path: join(dir, 'live-open-full.png'), fullPage: true });
  await new Promise((r) => setTimeout(r, 4000));
  const now = { me: await money(key.publicKey), shop: await money(shop) }, after = await status();
  console.log(`opened ${ms} ms after the click; paid ${(was.me - now.me) / 1e4} cent, ${(now.shop - was.shop) / 1e4} cent to the shop wallet`);
  console.log(`till: answers ${after.answers}, micro ${after.micro}, toSeats ${after.toSeatsMicro}, last ${JSON.stringify(after.last).slice(0, 400)}`);
  assert.equal(was.me - now.me, 10_000);
  assert.deepEqual(trouble, []);
} finally { await b.close(); }
process.exit(0);
