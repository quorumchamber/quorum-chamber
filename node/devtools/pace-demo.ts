// The page that times a computer (/fast/) end to end in a browser, with a floor that only counts times.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/pace-demo.ts [shots dir]
//
// The bins are made up, so nothing shot here is a picture of real computers. ENGINE=webkit for Safari's engine.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { cors, json } from '../src/http.ts';
import { BINS, Pace, binOf, countOf, paceDoor, type Paces } from '../src/real/pace.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

const row = (mid: number, wide: number, most: number) => Array.from({ length: BINS }, (_, i) => Math.round(most * Math.exp(-(((i - binOf(mid)) / wide) ** 2))));
const made = (): Paces => ({ mac: row(160, 3, 7), windows: row(420, 6, 6), iphone: row(330, 3, 8), android: row(1500, 6, 5) });
let pace = new Pace(), away = false;
const server = createServer(async (req, res) => {
  if (cors(req, res)) return;
  if (away) return json(res, 503, { error: 'away' });
  if (!(await paceDoor(req, res, req.url!, pace))) json(res, 404, { error: 'not here' });
});
await new Promise<void>((ok) => server.listen(3979, '127.0.0.1', ok));

const errors: string[] = [], browser = await engine.launch();
async function visit(phone: boolean, path = '/fast/') {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone });
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|503|Failed to load/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${SITE}${path}`);
  return p;
}
const timed = async (p: any) => {
  await p.getByRole('button', { name: /^Time (my|it)/ }).click();
  await p.getByText(/Fast enough\. Not big enough\.|Too much for one\./).waitFor({ timeout: 60_000 });
};
const wide = (p: any) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const phone of [false, true]) {
  const name = phone ? 'phone' : 'desk', at = (step: string) => join(shots, `${name}-${step}.png`);
  pace = new Pace(); away = false;
  // Nobody has been here: no picture of everybody, and this one is told it's the first.
  let p = await visit(phone);
  await p.waitForTimeout(500);
  await p.screenshot({ path: at('1-open') });
  assert.equal(await p.getByText('timed so far').count(), 0);
  await timed(p);
  await p.getByText('the first one timed here').waitFor();
  assert.equal(countOf(pace.by), 1);
  // A second go on the same browser hears where it stands and isn't counted again.
  await timed(p);
  await p.waitForTimeout(400);
  assert.equal(countOf(pace.by), 1);
  await p.close();

  pace = new Pace(made());
  const before = countOf(pace.by);
  p = await visit(phone, '/fast/?than=2');
  await p.getByText('took 0.02 seconds').waitFor();
  await p.getByRole('heading', { name: `${before} timed so far` }).waitFor();
  await timed(p);
  await p.getByRole('heading', { name: `${before + 1} timed so far` }).waitFor();
  assert.equal(await p.locator('[data-mine]').count(), 1);
  const said = await p.getByRole('region', { name: 'Your time', exact: true }).getByRole('status').innerText();
  await p.screenshot({ path: at('2-done'), fullPage: true });
  await p.locator('#picture canvas').screenshot({ path: at('3-picture') });
  assert.equal(await wide(p), 0);
  const link = await p.evaluate(() => { let to = ''; window.open = ((u: string) => { to = u; return null; }) as typeof window.open; (document.querySelector('#picture button.btn-primary, #picture button') as HTMLElement).click(); return new Promise<string>((ok) => setTimeout(() => ok(to), 600)); });
  console.log(name, JSON.stringify(said.slice(0, 420)), link ? decodeURIComponent(link).slice(-60) : 'no link');
  await p.close();

  // One of our own checks is never counted, and the page works while the floor is away.
  const now = countOf(pace.by);
  p = await visit(phone, '/fast/?test');
  await timed(p);
  await p.waitForTimeout(400);
  assert.equal(countOf(pace.by), now);
  await p.close();
  away = true;
  p = await visit(phone);
  await timed(p);
  await p.screenshot({ path: at('4-away') });
  await p.close();
}
assert.deepEqual(errors, []);
console.log(`all checked in ${process.env.ENGINE ?? 'chromium'}, shots in ${shots}`);
await browser.close();
server.close();
