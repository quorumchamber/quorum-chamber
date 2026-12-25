// Asks the live demo something on the live site, puts seats the answer called into the tab with the published weights, and
// checks that the browser came to the same bytes as the demo. Every seat is 12.6 MB to read, so it runs on GitHub:
//   gh workflow run own.yml -f question='Why do cats purr?' -f seats=2
// session.json is everything the floor sent and when, so that a film of the page can be drawn again from it.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This reads published weights. Start it on GitHub: gh workflow run own.yml');

const site = process.env.SITE ?? 'https://quorumchamber.com', out = process.argv[2] ?? '/tmp/shots', question = process.env.QUESTION || 'Why do cats purr?', seats = Number(process.env.SEATS ?? 2), phone = process.env.PHONE === 'true';
mkdirSync(out, { recursive: true });
const pw = createRequire(process.env.PLAYWRIGHT ?? import.meta.url)('playwright'), browser = await pw[process.env.ENGINE ?? 'chromium'].launch();
const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone }), errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push(e.message));
await page.addInitScript(`{
  const real = window.fetch, log = (window.told = []), at = () => Math.round(performance.now());
  window.fetch = async (url, o) => {
    const res = await real(url, o);
    if (!String(url).endsWith('/v1/chat') || !res.body) return res;
    const [a, b] = res.body.tee(), one = { at: at(), asked: JSON.parse(o.body), events: [] };
    log.push(one);
    (async () => { const r = b.pipeThrough(new TextDecoderStream()).getReader(); let buf = ''; for (;;) { const { value, done } = await r.read(); if (done) return; buf += value; for (let cut = buf.indexOf('\\n\\n'); cut >= 0; cut = buf.indexOf('\\n\\n')) { one.events.push([at(), buf.slice(0, cut)]); buf = buf.slice(cut + 2); } } })();
    return new Response(a, { status: res.status, headers: res.headers });
  };
}`);
await page.goto(`${site}/live/`);
await page.getByText('Chamber ready').waitFor({ timeout: 30_000 });
await page.getByLabel('Your message').fill(question);
await page.getByRole('button', { name: 'Ask', exact: true }).click();
const box = page.getByRole('region', { name: 'Work on this answer in your browser' }), now = () => page.evaluate(() => Math.round(performance.now())) as Promise<number>, presses: { at: number; name: string }[] = [];
await box.waitFor({ timeout: 60_000 });
await page.waitForTimeout(800);
await page.screenshot({ path: join(out, '0-offer.png') });
for (let i = 1; i <= seats; i++) {
  const more = box.getByRole('button', { name: i === 1 ? /^Put seat \d/ : /^Add seat \d/ });
  if (!(await more.count())) { console.log(`No seat adds a word after ${i - 1}.`); break; }
  const name = (await more.textContent()) as string, pressed = await now();
  presses.push({ at: pressed, name });
  await more.click();
  await box.getByText('is being written again', { exact: false }).waitFor({ timeout: 90_000 });
  console.log(`${name}: reading and checking it took ${(((await now()) - pressed) / 1000).toFixed(1)} s.`);
  await box.getByRole('link', { name: 'See it as a picture' }).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(900);
  console.log(`${await box.locator('h3').textContent()}. ${await box.locator('p').first().textContent()}`);
  await page.screenshot({ path: join(out, `${i}-did.png`) });
}
const said = await box.locator('p').first().textContent();
writeFileSync(join(out, 'picture.png'), Buffer.from((await page.locator('#picture canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))).split(',')[1], 'base64'));
const told = (await page.evaluate(() => (window as any).told)) as { events: [number, string][] }[];
writeFileSync(join(out, 'session.json'), JSON.stringify({ site, question, presses, told }));
const prints = told.map((t) => /"fingerprint":"(\w+)"/.exec(t.events.map(([, e]) => e).find((e) => e.startsWith('event: done')) ?? '')?.[1]);
console.log(`The answer was written ${prints.length} times, with ${new Set(prints).size === 1 ? 'the same fingerprint every time' : `different fingerprints: ${prints.join(', ')}`}.`);
await browser.close();
assert.deepEqual(errors, []);
assert.equal(new Set(prints).size, 1);
assert.match(said!, /matched our machines to the byte every time/);
