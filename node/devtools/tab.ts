// Seats in a browser tab, end to end on a local validator (127.0.0.1 only): a wallet signs once, the page itself starts
// answering through a relay, somebody opens a tab and asks the model, and the USDC has to land in the wallet.
//
//   (cd ../web && npx next dev -p 3941)      then      npx tsx devtools/tab.ts [shots dir]      (ENGINE=webkit for Safari's)
//
// Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { ChainReader } from '../src/chain/reader.ts';
import { Relay } from '../src/relay/relay.ts';
import { asking, localRelay, localRpc, standIn, testChain } from './testchain.ts';

const SITE = process.env.SITE ?? 'http://localhost:3941', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

async function main() {
  const { conn, holder: fund, pay, usdc, stop } = await testChain(), holder = await fund(1, 80_500n), asker = await fund(1, 1n);
  await pay(asker.publicKey, 5n);
  const relay = new Relay(), relayUrl = await relay.listen(), browser = await engine.launch(), errors: string[] = [];
  const room = (width: number, height: number) => browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  let asked = 0;
  const open = async (ctx: { newPage(): Promise<any> }) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => errors.push(e.message));
    page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
    await localRpc(page);
    await localRelay(page, relayUrl);
    await standIn(page, conn, holder, 'Test wallet', () => { asked++; });
    await page.goto(`${SITE}/seat/#claim`);
    // The wallet shows once the page runs. A click before that is lost.
    await page.getByRole('button', { name: 'Test wallet' }).waitFor();
    await page.getByText('Practice model', { exact: true }).click();
    return page;
  };
  const shot = async (page: any, name: string) => { await page.waitForTimeout(500); await page.locator('#claim').screenshot({ path: join(shots, `${name}.png`) }); };
  const figure = (page: any, i: number) => page.locator('#claim dl dd').nth(i).textContent() as Promise<string>;

  const desk = await room(1440, 900);
  // The browser's own notes, read instead of shown.
  await desk.addInitScript(() => {
    const w = window as any;
    w.said = JSON.parse(sessionStorage.getItem('said') ?? '[]');
    w.Notification = class { static permission = localStorage.getItem('ok') ?? 'default'; static async requestPermission() { localStorage.setItem('ok', 'granted'); return (this.permission = 'granted'); } constructor(title: string) { w.said.push(title); sessionStorage.setItem('said', JSON.stringify(w.said)); } close() {} };
  });
  const page = await open(desk), said = () => page.evaluate(() => (window as any).said) as Promise<string[]>;
  await page.getByRole('button', { name: 'Test wallet' }).waitFor();
  await shot(page, 'desk-1-start');
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await page.getByText(/^Costs /).waitFor();
  await page.locator('#claim-count').fill('80');
  await page.getByRole('button', { name: 'Claim 80 seats' }).waitFor();
  await page.getByText(/^Costs /).waitFor();
  const cost = await page.getByText(/^Costs /).textContent();
  await shot(page, 'desk-2-ready');
  await page.getByRole('button', { name: 'Claim 80 seats' }).click();
  const t0 = Date.now();
  await page.getByText('Your 80 seats are open in this tab').waitFor({ timeout: 60_000 });
  console.log(`${cost}\nfrom the click to open seats: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await shot(page, 'desk-3-open');
  assert.equal(relay.seats.size, 1);
  await page.getByRole('button', { name: 'Tell me when it pays' }).click();
  await page.getByRole('button', { name: 'You’ll hear when it pays' }).waitFor();

  // Any other page of the site opens the same seats again, and says so in a corner.
  await page.goto(`${SITE}/docs/`);
  await page.getByText('Your 80 seats are open').waitFor({ timeout: 60_000 });
  assert.equal(relay.seats.size, 1);
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, 'desk-3b-elsewhere.png') });
  await page.getByText('Your 80 seats are open').click();
  await page.getByText('Your 80 seats are open in this tab').waitFor({ timeout: 60_000 });

  // Somebody else opens a tab and asks. Every expert call of the answer goes to the page.
  const reader = new ChainReader(conn), ask = await asking(conn, usdc, asker, relayUrl);
  const { calls } = await ask('who holds the experts?', 8);
  await page.waitForTimeout(1500);
  assert.equal(await figure(page, 0), calls.toLocaleString('en-US'));
  assert.equal(await page.title(), `${calls} calls answered | Quorum`);
  await shot(page, 'desk-4-earned');
  assert.deepEqual(await said(), ['Your seats just answered their first call']);
  const purse = async () => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, holder.publicKey)).catch(() => null))?.value.amount ?? 0);
  assert.equal(await purse(), 0n);
  await page.getByRole('button', { name: /^Collect \$/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('#claim dl dd')[2].textContent !== '$0', null, { timeout: 60_000 });
  const got = await purse();
  assert.equal(got, calls * 2_000n, 'the wallet has what the calls were worth');
  const sum = await figure(page, 2);
  assert.equal(sum, await figure(page, 1), 'and the page says the same');
  assert.equal(Number(sum.slice(1)), Number(got) / 1e6);
  await shot(page, 'desk-5-paid');
  assert.deepEqual((await said()).slice(1), [`${sum} landed in your wallet`]);
  console.log(`the wallet got ${Number(got) / 1e6} USDC (local prices are 1,000x)`);

  // A reload carries on: same key, same sums, nothing to sign.
  await page.reload();
  await page.getByText('Your 80 seats are open in this tab').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  assert.equal(await figure(page, 2), sum);
  assert.equal(await page.getByRole('button', { name: /^Collect/ }).count(), 0, 'what was collected is not offered twice');
  // Only one tab serves. The other waits, and takes over when the first is closed.
  const second = await open(desk);
  await second.getByText('Another tab has your seats').waitFor({ timeout: 20_000 });
  await shot(second, 'desk-6-second-tab');
  await page.close();
  await second.getByText('Your 80 seats are open in this tab').waitFor({ timeout: 30_000 });
  const { calls: more } = await ask('and now?', 4);
  // Stopping pays out what is due and empties the browser's key into the wallet.
  const key = new PublicKey((await reader.nodes(2))[0].node.nodeKey), had = await conn.getBalance(key);
  await second.getByRole('button', { name: 'Stop here' }).click();
  await second.locator('#claim [data-at]').waitFor({ state: 'detached', timeout: 60_000 });
  assert.ok(had > 0);
  assert.equal(await conn.getBalance(key), 0, 'the key is empty');
  assert.equal(await purse(), got + more * 2_000n, 'the last calls were paid first');
  assert.equal(relay.seats.size, 0);

  const phone = await open(await room(390, 844));
  await phone.getByRole('button', { name: 'Test wallet' }).click();
  await phone.getByText('This wallet already holds seats').waitFor();
  await phone.locator('#claim-count').fill('12');
  await phone.getByRole('button', { name: 'Claim 12 seats' }).waitFor();
  await phone.getByText(/^Costs /).waitFor();
  await shot(phone, 'phone-1-move');
  await phone.getByRole('button', { name: 'Claim 12 seats' }).click();
  await phone.getByText('Your 12 seats are open in this tab').waitFor({ timeout: 60_000 });
  await shot(phone, 'phone-2-open');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'nothing is wider than the phone');
  await phone.getByText('Another computer').click();
  await phone.locator('#claim-node').waitFor();
  await shot(phone, 'phone-3-other');
  assert.deepEqual(errors, []);
  console.log(`the wallet was asked ${asked} times · pictures in ${shots}`);
  await browser.close();
  await relay.close();
  stop();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
