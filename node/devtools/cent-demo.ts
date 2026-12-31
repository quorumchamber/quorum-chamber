// The page at /settle/ in a browser, against a local validator: ask, watch the seats, sign with a stand-in wallet, read the
// answer, and check on chain who got what. `next dev` of the site has to run with NEXT_PUBLIC_FLOOR_URL=http://localhost:3979.
//
//   [ENGINE=webkit] [ANSWERS=answers.json] npx tsx devtools/cent-demo.ts <folder for pictures>
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import type { PublicKey } from '@solana/web3.js';
import { centRoom } from './cent-room.ts';
import { localRpc, standIn } from './testchain.ts';

const dir = process.argv[2] ?? '.', site = process.env.SITE ?? 'http://localhost:3977', { default: pw } = await import(join(homedir(), 'git/still/devtools/node_modules/playwright/index.js'));
const room = await centRoom({ port: 3979, file: process.env.ANSWERS, paceMs: 60 }), { conn, usdc, buyer, shop, seated } = room;
const money = async (to: PublicKey) => Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, to), 'confirmed')).value.amount);
const b = await pw[process.env.ENGINE ?? 'chromium'].launch();
const visit = async (width: number, height: number, wallet: boolean, refuse = { now: false }, query = '') => {
  const page = await (await b.newContext({ viewport: { width, height }, deviceScaleFactor: width < 500 ? 2 : 1, ...(width < 500 ? { hasTouch: true, isMobile: true } : {}) })).newPage(), trouble: string[] = [];
  page.on('console', (m: any) => { if (m.type() === 'error' && !/402|favicon|404/.test(m.text())) trouble.push(m.text()); });
  page.on('pageerror', (e: Error) => trouble.push(e.message));
  await localRpc(page);
  if (wallet) await standIn(page, conn, buyer, 'Phantom', () => { if (refuse.now) throw new Error('User rejected the request.'); });
  await page.goto(`${site}/settle/${query}`, { waitUntil: 'networkidle' });
  return { page, trouble, refuse };
};
const fits = async (page: any, what: string) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `${what} is wider than the screen`);
try {
  for (const [name, w, h] of [['wide', 1440, 1000], ['phone', 390, 844]] as const) {
    const { page, trouble, refuse } = await visit(w, h, true), was = { buyer: await money(buyer.publicKey), shop: await money(shop.publicKey), seats: await Promise.all(seated.map((s) => money(s.wallet))) }, shot = (at: string) => page.screenshot({ path: join(dir, `${name}-${at}.png`), fullPage: at === 'open' });
    await shot('ask');
    await page.getByRole('button', { name: /night/ }).click();
    await page.waitForTimeout(1500);
    await shot('work');
    await page.getByText('It opens for a cent').waitFor();
    assert.ok(!(await page.content()).includes('rotates on its axis'), 'the words are on the page before they are paid for');
    await page.waitForTimeout(500);
    await shot('sealed');
    refuse.now = true;
    await page.getByRole('button', { name: /Open it for 1¢/ }).click();
    await page.getByText('nothing was paid').waitFor();
    refuse.now = false;
    const t0 = Date.now();
    await page.getByRole('button', { name: /Open it for 1¢/ }).click();
    await page.getByText('sealed before you paid').waitFor();
    const ms = Date.now() - t0;
    await page.waitForTimeout(2200);
    await shot('open');
    await fits(page, name);
    const now = { buyer: await money(buyer.publicKey), shop: await money(shop.publicKey), seats: await Promise.all(seated.map((s) => money(s.wallet))) }, got = now.seats.map((v, i) => v - was.seats[i]);
    assert.equal(was.buyer - now.buyer, 10_000);
    assert.ok(got.every((v) => v > 0) && got.reduce((x, y) => x + y) <= 9_000 && got.reduce((x, y) => x + y) > 8_990);
    assert.equal(now.shop - was.shop, 10_000 - got.reduce((x, y) => x + y));
    assert.deepEqual(trouble, []);
    console.log(`${name}: opened ${ms} ms after the click; ${got.map((v) => v / 1e4).join(' + ')} cents to three holders, ${(now.shop - was.shop) / 1e4} to us`);
    await page.close();
  }
  const { page, trouble } = await visit(390, 844, false);
  await page.getByRole('button', { name: /cat/ }).click();
  const app = page.getByRole('link', { name: 'Open in Phantom' });
  await app.waitFor();
  const back = new URL(decodeURIComponent(new URL((await app.getAttribute('href'))!).pathname.split('/browse/')[1]));
  assert.equal(back.pathname, '/settle/');
  await page.screenshot({ path: join(dir, 'phone-none.png') });
  assert.deepEqual(trouble, []);
  assert.equal(room.till.count.answers, 2);
  // The same address as the wallet's own browser opens it: the question is asked by itself.
  const there = await visit(390, 844, true, { now: false }, back.search);
  await there.page.getByText('It opens for a cent').waitFor();
  assert.equal(await there.page.getByLabel('Your question').inputValue(), 'Name my cat. She steals socks.');
  assert.equal(new URL(there.page.url()).search, '');
  assert.deepEqual(there.trouble, []);
  console.log('without a wallet a phone hands the question over to the wallet app, and it is answered there');
} finally { await b.close(); room.close(); }
process.exit(0);
