// Sits in one of the live demo's seats without a wallet, on the live site and with the published weights, and checks that
// what the browser worked out was the same as the demo's own answers. It reads 12.6 MB of weights, so it runs on GitHub:
//   gh workflow run sit.yml -f seconds=40
// session.json is everything the floor told the page and when, so that a film of the page can be drawn again from it.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This reads published weights. Start it on GitHub: gh workflow run sit.yml');

const site = process.env.SITE ?? 'https://quorumchamber.com', out = process.argv[2] ?? '/tmp/shots', seconds = Number(process.env.SECONDS_IN ?? 40), seat = process.env.SEAT;
mkdirSync(out, { recursive: true });
const pw = createRequire(process.env.PLAYWRIGHT ?? import.meta.url)('playwright'), browser = await pw[process.env.ENGINE ?? 'chromium'].launch(), page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }), errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push(e.message));
await page.addInitScript(`{
  const real = window.fetch, log = (window.told = []), at = () => Math.round(performance.now());
  window.fetch = async (url, o) => {
    const res = await real(url, o), path = String(url).split('/v1/')[1];
    if (path === 'sat') { const got = JSON.parse(o.body).got; res.clone().json().then((d) => log.push({ at: at(), sat: d, got })); }
    if (path === 'sit') {
      const [a, b] = res.body.tee();
      (async () => { const r = b.pipeThrough(new TextDecoderStream()).getReader(); let buf = ''; for (;;) { const { value, done } = await r.read(); if (done) return; buf += value; for (let cut = buf.indexOf('\\n\\n'); cut >= 0; cut = buf.indexOf('\\n\\n')) { log.push({ at: at(), told: buf.slice(0, cut) }); buf = buf.slice(cut + 2); } } })().catch(() => {});
      return new Response(a, { status: res.status, headers: res.headers });
    }
    return res;
  };
}`);
await page.goto(`${site}/sit/${seat ? `?seat=${seat}` : ''}`);
const button = page.getByRole('button', { name: /^Take seat / });
await button.waitFor({ timeout: 30_000 });
const name = (await button.textContent()) as string;
await page.waitForTimeout(5000);
await page.screenshot({ path: join(out, '1-look.png') });
const pressed = await page.evaluate(() => Math.round(performance.now()));
await button.click();
await page.getByText('You’re in.').waitFor({ timeout: 90_000 });
const inAt = await page.evaluate(() => Math.round(performance.now()));
await page.waitForTimeout(seconds * 1000);
await page.screenshot({ path: join(out, '2-in.png') });
await page.screenshot({ path: join(out, '3-full.png'), fullPage: true });
const figure = async (i: number) => Number(((await page.locator('aside dd').nth(i).textContent()) as string).replace(/\D/g, '')), worked = await figure(0), same = await figure(1);
const told = await page.evaluate(() => (window as any).told);
writeFileSync(join(out, 'session.json'), JSON.stringify({ site, name, pressed, inAt, told }));
console.log(`${name.replace('Take', 'Took')} on ${site}: seated ${((inAt - pressed) / 1000).toFixed(1)} s after the press. ${worked} calls answered in ${seconds} s, ${same} the same as the demo's own answers to the byte.`);
await browser.close();
assert.deepEqual(errors, []);
assert.ok(worked > 0 && worked === same);
