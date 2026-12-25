// The page where somebody sits in without a wallet (/sit/), end to end in a browser and with nothing downloaded: this
// process reads the book out loud, its seats are of the real size with made-up weights, and Hugging Face's name answers here.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/sit-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { REAL_ROOT, room } from './sit-room.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

const { prints, root, index, piece, guests, now, floor } = await room([926, 927]), server = createServer((req, res) => void floor(req, res));
await new Promise<void>((go) => server.listen(3979, '127.0.0.1', go));

const errors: string[] = [], browser = await engine.launch(), until = async (what: string, ok: () => boolean) => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited for ${what}`); };
async function visit(path: string, phone = false) {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, ...(process.env.ENGINE === 'firefox' ? {} : { isMobile: phone }) });
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.route('**/olmoe.prints', (r: any) => r.fulfill({ status: 200, body: prints }));
  // The root on Solana is of the published weights. These are made up, so the page is given theirs.
  await p.route('**/_next/static/**', async (r: any) => { const got = await r.fetch(), js = await got.text(); return js.includes(REAL_ROOT) ? r.fulfill({ response: got, body: js.replaceAll(REAL_ROOT, root) }) : r.fulfill({ response: got }); });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length' };
  await p.route('https://huggingface.co/**', async (r: any) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('.json')) return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: index });
    await new Promise((go) => setTimeout(go, 150));
    const got = piece(r.request().headers().range);
    await r.fulfill({ status: 206, headers: { ...cors, 'content-range': got.range }, body: got.bytes });
  });
  await p.goto(SITE + path);
  return p;
}
const figure = async (p: any, i: number) => Number(((await p.locator('aside dd').nth(i).textContent()) as string).replace(/\D/g, ''));

// The front page reads the same book, and "Take seat" there is the only press it takes.
for (const phone of [true, false]) {
  const f = await visit('/', phone), take = f.getByRole('link', { name: /^Take seat 92[67]$/ });
  await take.waitFor();
  await f.waitForTimeout(9000);
  await f.screenshot({ path: join(shots, phone ? 'front-phone.png' : 'front.png') });
  assert.ok((await f.locator('form [class*="called"]').count()) > 2, 'words that call the seat');
  assert.deepEqual([guests.around, guests.now], [1, 0]);
  if (phone) { assert.equal(await f.evaluate(() => document.documentElement.scrollWidth), 390); await f.close(); continue; }
  now.busy = true;
  await f.getByText('Answering somebody').waitFor({ timeout: 8000 });
  now.busy = false;
  await f.getByText('Reading A Christmas Carol', { exact: true }).waitFor({ timeout: 8000 });
  await f.evaluate(() => scrollTo(0, 4000));
  await until('nobody to be read to once it is out of sight', () => guests.around === 0);
  await f.evaluate(() => scrollTo(0, 0));
  await until('the reading to go on', () => guests.around === 1);
  const seat = (await take.textContent())!.replace(/\D/g, '');
  await take.click();
  await f.getByText('You’re in.').waitFor({ timeout: 30_000 });
  assert.equal(new URL(f.url()).search, `?seat=${seat}`);
  await until('its answers', () => guests.now === 1);
  await f.close();
  await until('it to be gone', () => guests.around === 0);
}

const p = await visit('/sit/?seat=926');
await p.getByRole('button', { name: 'Take seat 926' }).waitFor();
await p.waitForTimeout(6000);
await p.screenshot({ path: join(shots, 'sit-1-look.png') });
assert.equal(guests.now, 0, 'looking on isn’t sitting');
await p.getByRole('button', { name: 'Take seat 926' }).click();
await p.getByText('You’re in.').waitFor({ timeout: 20_000 });
await until('its first answers', () => guests.same > 20);
await p.waitForTimeout(9000);
await p.screenshot({ path: join(shots, 'sit-2-in.png') });
await p.screenshot({ path: join(shots, 'sit-2-full.png'), fullPage: true });
const [worked, same] = [await figure(p, 0), await figure(p, 1)];
assert.ok(worked > 20 && worked === same, `${worked} worked out, ${same} the same`);
assert.ok((await p.locator('[class*="mine"]').count()) > 5, 'words in color');
// The whole book: my words are white in it, and a mark says which words it is and whose.
const wall = p.locator('canvas[aria-label*="words have a color"]');
await wall.scrollIntoViewIfNeeded();
await p.getByText(/words are yours, in white/).waitFor({ timeout: 10_000 });
const whole = await p.getByRole('heading', { name: 'of the whole book is in color' }).textContent(), first = guests.mural.by.findLastIndex((x) => x > 0), side = await wall.evaluate((c: HTMLCanvasElement) => ({ cols: c.clientWidth / 5 }));
assert.ok(guests.mural.done > 10 && first >= 0, `${whole}: ${guests.mural.done} words`);
await wall.hover({ position: { x: (first % side.cols) * 5 + 2, y: Math.floor(first / side.cols) * 5 + 2 } });
await p.getByText('Yours', { exact: true }).waitFor({ timeout: 5000 });
await p.screenshot({ path: join(shots, 'wall-1.png') });
const png = await p.locator('canvas[role=img][aria-label^="The last lines"]').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'));
writeFileSync(join(shots, 'sit-3-picture.png'), Buffer.from(png.split(',')[1], 'base64'));

// Somebody asks the demo something: the book waits, and goes on after.
now.busy = true;
await p.getByText('Somebody asked it a question.').waitFor({ timeout: 8000 });
now.busy = false;
await p.getByText('You’re in.').waitFor({ timeout: 8000 });

// A connection that breaks comes back on the same seat, and the counts go on.
const at = await figure(p, 0), sat = guests.sat;
server.closeAllConnections();
await until('it to come back', () => guests.around === 1);
await until('it to answer again', () => guests.sat === sat + 1);
await p.waitForTimeout(3000);
assert.ok((await figure(p, 0)) > at);

// An answer of ours that is wrong shows as one that differs.
now.wrong = true;
await until('one that differs', () => guests.answered > guests.same);
now.wrong = false;
await p.waitForTimeout(1500);
assert.ok((await figure(p, 1)) < (await figure(p, 0)));
await p.close();
await until('it to be gone', () => guests.around === 0);
// Two of them, the second by the first one's link: each sees the other's words, and whoever sent the link hears that they came.
const host = await visit('/sit/?seat=926'), take = async (q: any, seat: number) => { await q.getByRole('button', { name: `Take seat ${seat}` }).click(); await q.getByText('You’re in.').waitFor({ timeout: 20_000 }); };
await take(host, 926);
await host.getByText('on your own').waitFor({ timeout: 30_000 });
await host.screenshot({ path: join(shots, 'pair-0-alone.png'), fullPage: true });
const mate = await visit('/sit/?seat=927&by=926', true);
await mate.getByText('Your friend is in seat 926 right now').waitFor({ timeout: 20_000 });
await take(mate, 927);
await host.getByText('Your friend just sat down in seat 927.').waitFor({ timeout: 20_000 });
await host.getByText('With your friend it’s').waitFor({ timeout: 20_000 });
await mate.getByText('With your friend it’s').waitFor({ timeout: 30_000 });
await host.waitForTimeout(12_000);
await host.screenshot({ path: join(shots, 'pair-1-host.png'), fullPage: true });
await mate.screenshot({ path: join(shots, 'pair-2-phone.png'), fullPage: true });
assert.equal(await mate.evaluate(() => document.documentElement.scrollWidth), 390);
const parts = ((await host.getByRole('heading', { name: 'With your friend' }).textContent()) as string).match(/\d+(?=%)/g)!.map(Number);
assert.ok(parts[1] > parts[0] + 5, `${parts.join(' and ')} percent`);
assert.ok((await host.locator('[class*="theirs"]').count()) > 3, 'words in a friend’s color');
await host.getByRole('button', { name: 'Use the latest lines' }).click();
await host.waitForTimeout(800);
writeFileSync(join(shots, 'pair-3-picture.png'), Buffer.from((await host.locator('canvas[role=img][aria-label^="The last lines"]').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))).split(',')[1], 'base64'));
await mate.close();
await host.getByText('on your own').waitFor({ timeout: 40_000 });
await host.close();
await until('both to be gone', () => guests.around === 0);

const quiet = now.read;
await new Promise((r) => setTimeout(r, 2500));
assert.equal(now.read, quiet, 'nothing is read to an empty room');

// A friend's link, on a phone.
const q = await visit('/sit/?by=300', true);
await q.getByText('Your friend sat in seat 300.').waitFor();
await q.getByRole('button', { name: /^Take seat 92[67]$/ }).waitFor();
// The button at the whole book sits down too, and brings the page that is read back into view.
await q.getByRole('button', { name: 'Color your own words' }).click();
await q.waitForFunction(() => { const r = document.querySelector('[class*="book"]')!.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; }, null, { timeout: 5000 });
await q.getByText('You’re in.').waitFor({ timeout: 20_000 });
await q.waitForTimeout(12_000);
await q.screenshot({ path: join(shots, 'sit-4-phone.png') });
await q.screenshot({ path: join(shots, 'sit-4-phone-full.png'), fullPage: true });
await q.locator('canvas[aria-label*="words have a color"]').scrollIntoViewIfNeeded();
await q.waitForTimeout(1500);
await q.screenshot({ path: join(shots, 'wall-2-phone.png') });
assert.equal(await q.evaluate(() => document.documentElement.scrollWidth), 390, 'nothing sticks out on a phone');

// A seat the book hardly calls says so, and there is a way to a busier one.
const r = await visit('/sit/?seat=300');
await r.getByText('Seat 300 is a quiet one').waitFor();
await r.screenshot({ path: join(shots, 'sit-5-quiet.png') });
await r.getByRole('link', { name: 'Take a busier one' }).click();
await r.getByRole('button', { name: /^Take seat 92[67]$/ }).waitFor();
await r.close(); await q.close();

// Others in the room. Nobody else's calls are made up here, so those who come are only marked as having answered.
const crowd: (() => void)[] = [], comes = (seats: number[], computer = false) => {
  crowd.push(guests.join({ event: () => {}, end: () => {} } as never, { seats, computer }));
  ([...(guests as unknown as { here: Map<string, { answered: number }> }).here.values()].at(-1)!).answered = 1;
};
for (const phone of [false, true]) {
  const t = await visit(phone ? '/sit/?by=412' : '/sit/?seat=926', phone);
  if (!phone) {
    await t.getByRole('button', { name: 'Take seat 926' }).click();
    await t.getByText('You’re in.').waitFor({ timeout: 20_000 });
    // The room is told with the first words read. Whoever is there by then was there first.
    for (let i = 0; i < 100 && !(await figure(t, 0)); i++) await t.waitForTimeout(100);
    assert.equal(await t.getByText('People sitting now').count(), 0, 'somebody alone is not told so');
    comes([412]);
    await t.getByText('Somebody just sat down in seat 412.').waitFor({ timeout: 8000 });
    assert.equal(await figure(t, 2), 2);
    await t.screenshot({ path: join(shots, 'sit-6-two.png') });
    comes(Array.from({ length: 32 }, (_, i) => 100 + i * 7), true);
    await t.getByText('Seat 100 and 31 more just filled.').waitFor({ timeout: 8000 });
    for (let i = 0; i < 30; i++) comes([(i * 337 + 5) % 1024]);
    await t.waitForTimeout(9000);
    assert.deepEqual([await figure(t, 2), await figure(t, 3)], [33, 1 + new Set([412, ...Array.from({ length: 32 }, (_, i) => 100 + i * 7), ...Array.from({ length: 30 }, (_, i) => (i * 337 + 5) % 1024)]).size]);
  } else await t.getByText('Your friend is in seat 412 right now.').waitFor({ timeout: 8000 });
  await t.waitForTimeout(3000);
  await t.screenshot({ path: join(shots, phone ? 'sit-7-phone-room.png' : 'sit-7-room.png') });
  if (phone) { await t.screenshot({ path: join(shots, 'sit-7-phone-room-full.png'), fullPage: true }); assert.equal(await t.evaluate(() => document.documentElement.scrollWidth), 390); }
  await t.close();
}
for (const leave of crowd) leave();
console.log(`${guests.answered} calls answered by guests, ${guests.same} the same. Pictures in ${shots}`);
assert.deepEqual(errors.filter((e) => !/ERR_|Failed to load|NetworkError|access control|connection was lost/i.test(e)), []);
await browser.close();
guests.close();
server.closeAllConnections();
server.close();
