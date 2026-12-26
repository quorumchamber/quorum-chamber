// "Run one of its experts" on /run-ling-3-3-flash/ end to end in a browser, with nothing downloaded: this process answers like
// Hugging Face, with made-up bytes in the shape of the published files.
//
//   (cd ../web && NEXT_PUBLIC_LING_FILES=http://localhost:3979/ling npx next dev -p 3977)      then      npx tsx devtools/ling-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { cors } from '../src/http.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];
const { HIDDEN, INTER, READ_BYTES, whereIs } = await import(new URL('../../web/src/lib/ling.ts', import.meta.url).href);

const raw = Buffer.alloc(READ_BYTES);
for (let k = 0, at = 0, s = 7; k < 3; k++) {
  for (const end = at + HIDDEN * INTER; at < end; at++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const c = (s >>> 16) & 255; raw[at] = (c & 127) > 0x5f ? c & 0x9f : c; }
  for (const end = at + 320 * 4; at < end; at += 4) { s = (Math.imul(s, 1664525) + 1013904223) | 0; raw.writeFloatLE((1 + ((s >>> 16) & 255) / 64) * 2e-3, at); }
}
const asked: string[] = [];
let away = false;
const server = createServer(async (req, res) => {
  if (cors(req, res)) return;
  const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '');
  if (away || !m || !req.url!.startsWith('/ling/')) { res.writeHead(away ? 503 : 404); return void res.end(); }
  const a = Number(m[1]), b = Number(m[2]);
  asked.push(`${req.url!.slice(6)} ${a} ${b}`);
  res.writeHead(206, { 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/9900000000` });
  for (let at = 0; at < raw.length; at += 1 << 20) { res.write(raw.subarray(at, at + (1 << 20))); await new Promise((ok) => setTimeout(ok, 60)); }
  res.end();
});
await new Promise<void>((ok) => server.listen(3979, '127.0.0.1', ok));

const errors: string[] = [], browser = await engine.launch();
try {
  await Promise.all([['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]].map(async ([name, viewport]) => {
    const page = await (await browser.newContext({ viewport, hasTouch: name === 'phone', deviceScaleFactor: 2 })).newPage();
    page.on('console', (m: any) => { if ((m.type() === 'error' || m.type() === 'warning') && !/preloaded using link preload|status of 503/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e: Error) => errors.push(`${name}: ${e.message}`));
    await page.goto(`${SITE}/run-ling-3-3-flash/#16.Kim~64.Lee`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: join(shots, `${name}-top.png`) });
    await page.getByRole('button', { name: 'run one expert right now' }).click();
    const one = page.locator('#one');
    await page.waitForTimeout(900);
    await one.getByRole('button', { name: 'Run one' }).click();
    await one.getByText(/of 15\.7 MB/).waitFor();
    await one.screenshot({ path: join(shots, `${name}-busy.png`) });
    await one.getByText('ms an answer').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1300);
    assert.match(await one.locator('ol').innerText(), /at that pace\s+[\d.]+ m?s/);
    await one.screenshot({ path: join(shots, `${name}-done.png`) });
    console.log(name, await one.locator('ol').innerText());
    const [, layer, expert] = /layer (\d+), expert (\d+)/.exec(await one.locator('figcaption').innerText())!, w = whereIs(Number(layer), Number(expert));
    assert.ok(asked.includes(`${w.file} ${w.from} ${w.to}`), 'it read the expert it names');
    assert.ok(decodeURIComponent((await one.getByRole('link', { name: 'Post it' }).getAttribute('href'))!).includes(`layer ${layer}, expert ${expert}`));
    assert.equal(await page.getByText('Kim', { exact: true }).count(), 1, 'the group is still there');
    await one.getByRole('button', { name: 'Run another' }).click();
    await one.getByText('2 of them have run').waitFor({ timeout: 30_000 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('canvas').first().screenshot({ path: join(shots, `${name}-wheel.png`) });
  }));
  assert.deepEqual(errors, []);
  away = true;
  const page = await browser.newPage();
  await page.goto(`${SITE}/run-ling-3-3-flash/#one`, { waitUntil: 'networkidle' });
  assert.ok(await page.evaluate(() => document.getElementById('one')!.getBoundingClientRect().top) < 400, 'a shared link lands on it');
  await page.locator('#one').getByRole('button', { name: 'Run one' }).click();
  await page.getByText('could not be read just now').waitFor({ timeout: 60_000 });
  console.log('all good', shots);
} finally { await browser.close(); server.close(); server.closeAllConnections(); }
