// Takes one of the 600 experts on the live site (/600/?test) the way a visitor does, with GLM-5.2's published weights, and
// checks that the browser came to the bytes the word was worked out with. It reads 81 MB, so it runs on GitHub:
//   gh workflow run six.yml
// It is one of our own checks and leaves nothing on the board. session.json is what it was given and how long each part took.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This reads published weights. Start it on GitHub: gh workflow run six.yml');

const site = process.env.SITE ?? 'https://quorumchamber.com', out = process.argv[2] ?? '/tmp/shots', phone = process.env.PHONE === 'true';
mkdirSync(out, { recursive: true });
const pw = createRequire(process.env.PLAYWRIGHT ?? import.meta.url)('playwright'), browser = await pw[process.env.ENGINE ?? 'chromium'].launch();
const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone }), errors: string[] = [], told: { at: number; what: string; sent: unknown; got: unknown }[] = [];
page.on('pageerror', (e: Error) => errors.push(e.message));
page.on('response', async (r: any) => { const what = /\/v1\/600\/?(\w*)$/.exec(r.url()); if (what && r.request().method() === 'POST') told.push({ at: Date.now(), what: what[1], sent: r.request().postDataJSON(), got: await r.json().catch(() => null) }); });
await page.goto(`${site}/600/?test`);
await page.getByText(/^(Nobody has answered yet|\d+ of 600 answered|All 600)/).waitFor({ timeout: 30_000 });
const before = await page.locator('section[aria-label="The 600 experts"] h2').textContent(), board = await (await fetch('https://quorum-floor.onrender.com/v1/600')).json();
// What the page said about its expert, and when: the film is drawn from it.
const lines: { at: number; rows: string[] }[] = [];
await page.exposeFunction('heard', (at: number, rows: string[]) => { lines.push({ at, rows }); });
await page.evaluate(() => {
  let last = '';
  new MutationObserver(() => { const rows = [...document.querySelectorAll('section[aria-label="Your expert"] li')].map((l) => `${(l as HTMLElement).dataset.at}|${l.lastElementChild!.textContent}`), now = rows.join(); if (rows.length && now !== last) { last = now; (window as any).heard(Date.now(), rows); } }).observe(document.querySelector('main')!, { subtree: true, childList: true, characterData: true, attributes: true });
});
const pressed = Date.now();
await page.getByRole('button', { name: /^(Take an expert|Answer one again)$/ }).click();
await page.getByText(/^You have expert/).waitFor({ timeout: 30_000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: join(out, '1-reads.png') });
await page.getByRole('heading', { name: /^Your browser answered for/ }).waitFor({ timeout: 240_000 });
const took = Date.now() - pressed;
await page.waitForTimeout(600);
await page.screenshot({ path: join(out, '2-did.png') });
const rows = (await page.locator('ol li').allInnerTexts()).map((t: string) => t.replace(/\s*\n\s*/g, ': '));
console.log(`${await page.getByRole('heading', { name: /^Your browser answered for/ }).textContent()} ${(took / 1000).toFixed(1)} s from the press.\n${rows.join('\n')}`);
await page.getByLabel('Leave your initials on it').fill('QRM');
await page.getByRole('button', { name: 'Sign it' }).click();
await page.getByText('Your initials are on the board.').waitFor();
writeFileSync(join(out, 'picture.png'), Buffer.from((await page.locator('#picture canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))).split(',')[1], 'base64'));
writeFileSync(join(out, 'session.json'), JSON.stringify({ site, run: process.env.GITHUB_RUN_ID ?? null, pressed, took, rows, board, lines: lines.map((l) => ({ ...l, at: l.at - pressed })), told: told.map((t) => ({ ...t, at: t.at - pressed })) }));
await page.goto(`${site}/600/?test`);
await page.getByText(/^(Nobody has answered yet|\d+ of 600 answered|All 600)/).waitFor({ timeout: 30_000 });
console.log(`The board said “${before}” before, and “${await page.locator('section[aria-label="The 600 experts"] h2').textContent()}” after.`);
await browser.close();
assert.deepEqual(errors, []);
assert.ok(rows.some((r: string) => /12,292 bytes.*the same/.test(r)));
