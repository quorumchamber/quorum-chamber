// The shared room (/room/) with three people in it, end to end in a browser and with nothing downloaded: this process answers
// like the floor with the floor's own Rooms, its seats are of the real size with made-up weights, and Hugging Face's name
// answers here.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/room-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { quantBatch } from '../src/real/arena.ts';
import { OLMOE as C, type ExpertCall } from '../src/real/moe.ts';
import { Own } from '../src/real/own.ts';
import { roomDoor, Rooms, type RoomMsg } from '../src/real/rooms.ts';
import { madeUp, room } from './sit-room.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

const SEATS = [41, 402, 779, 526, 77, 900], OFTEN = [0.38, 0.36, 0.36, 0.34, 0.3, 0.3], made = await room(SEATS), open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const kept = JSON.parse(readFileSync(new URL('../../web/src/data/room.json', import.meta.url), 'utf8')) as { said: string[] };
const asked: RoomMsg[][] = [], now = { pace: 60 };
let seed = 7;
const dice = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const rooms = new Rooms({
  seats: 1024, lively: () => SEATS,
  ask: ({ messages, own: seats, out }) => {
    let gone = false;
    asked.push(messages);
    const own = new Own(seats), call = own.hear((async (_l, x, jobs) => made.own.answer(x, jobs)) as ExpertCall);
    void (async () => {
      out.event('queue', { position: 0 });
      await new Promise((go) => setTimeout(go, 400));
      for (const [i, text] of kept.said.entries()) {
        await new Promise((go) => setTimeout(go, now.pace));
        if (gone) return;
        const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, k) => Math.sin((k + 1) * (i + 1)))], C.hidden);
        for (const [k, seat] of SEATS.entries()) if (dice() < OFTEN[k]) await call(Math.floor(seat / 64), x, [{ seat, tok: 0 }] as never);
        const calls = own.of();
        out.event('token', { i: i + 1, text, ...(calls.length && { own: calls }) });
      }
      out.event('done', { tokens: kept.said.length, ms: 3000, firstMs: 400, fingerprint: 'a'.repeat(64) }); out.end();
    })();
    return () => { gone = true; };
  },
});
async function floor(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
  for (const [k, v] of Object.entries(open)) res.setHeader(k, v);
  if (await roomDoor(req, res, new URL(req.url!, 'http://floor'), rooms)) return;
  res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not here"}');
}
const server = createServer((req, res) => void floor(req, res));
await new Promise<void>((go) => server.listen(3979, '127.0.0.1', go));

// The page writes the root out, and here its code has another one than the page that was sent: React draws that part again and says so.
const errors: string[] = [], swapped = (t: string) => t.includes(made.root) || t.startsWith('Encountered a script tag'), browser = await engine.launch();
async function visit(hash = '', phone = false) {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, ...(process.env.ENGINE === 'firefox' ? {} : { isMobile: phone }) }), p = await ctx.newPage();
  p.on('pageerror', (e: Error) => { if (!swapped(e.message)) errors.push(e.message); });
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|503|ERR_|Failed to load|access control/.test(m.text()) && !swapped(m.text())) errors.push(m.text()); });
  await madeUp(p, made);
  // Playwright's phone still says it has a mouse.
  if (phone) await p.addInitScript(() => { const real = window.matchMedia.bind(window); window.matchMedia = (q: string) => (q === '(pointer: coarse)' ? { ...real(q), matches: true, media: q } as MediaQueryList : real(q)); });
  await p.goto(`${SITE}/room/${hash}`);
  return p;
}
const shot = (p: any, name: string) => p.screenshot({ path: join(shots, `${name}.png`) });
const flat = async (p: any, w: number) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), w, 'nothing sticks out to the side');
const come = async (p: any, name: string, button: string) => { await p.getByLabel('Your name in the room').fill(name); await p.getByRole('button', { name: button }).click(); };
const lit = (p: any) => p.locator('section[aria-label="Conversation"] p span[style*="color"]').count() as Promise<number>;

const ana = await visit();
await ana.waitForTimeout(600);
await shot(ana, 'desk-1-door-writing');
await ana.waitForTimeout(8500);
await shot(ana, 'desk-2-door');
await come(ana, 'Ana', 'Start a room');
await ana.getByText('You are the first one here').waitFor();
// A computer that gets its seat quickly takes a second one while the room is small.
await ana.getByText('You hold seats 41 and 402').waitFor({ timeout: 30_000 });
await shot(ana, 'desk-3-alone');
const hash = new URL(ana.url()).hash;
assert.match(hash, /^#[a-z0-9]{12}$/);

const ben = await visit(hash, true);
await ben.waitForTimeout(9000);
await flat(ben, 390);
await shot(ben, 'phone-1-door');
await ben.screenshot({ path: join(shots, 'phone-1-door-all.png'), fullPage: true });
await come(ben, 'Ben', 'Come in');
// A phone is asked first.
await ben.getByText('You hold seat 779').waitFor({ timeout: 12_000 }).catch(async (e: Error) => { await shot(ben, 'phone-stuck'); throw e; });
await shot(ben, 'phone-2-one');
await ben.getByRole('button', { name: 'Take one more, 13 MB' }).click();
await ben.getByText('You hold seats 779 and 526').waitFor({ timeout: 30_000 });
const cy = await visit(hash);
await come(cy, 'Cy', 'Come in');
// The room has four now, so whoever comes next has one.
await cy.getByText('You hold seat 77').waitFor({ timeout: 30_000 });
assert.equal(await cy.getByRole('button', { name: /Take one/ }).count(), 0);
await ana.getByText('3 of you are here').waitFor();
await shot(ben, 'phone-2-first');
await flat(ben, 390);

// A question by one of them is answered for all three, and each browser colors its words for everybody.
await ben.getByRole('button', { name: 'Who should drive on our road trip?' }).click();
await cy.waitForTimeout(1900);
await shot(cy, 'desk-4-writing');
for (const p of [ana, ben, cy]) await p.getByText(/of \d+ words$/).first().waitFor({ timeout: 20_000 });
await ana.waitForTimeout(700);
assert.equal(asked[0][0].content.match(/with (.*)\. Answer/)?.[1], 'Ana, Ben and Cy');
const count = await Promise.all([ana, ben, cy].map(lit));
assert.ok(count[0] > 15 && count.every((n) => n === count[0]), `the same colors for all: ${count}`);
const text = await ana.getByText(/of \d+ words$/).first().textContent();
for (const n of ['Ana', 'Ben', 'Cy']) assert.match(text!, new RegExp(`${n} \\d+`));

// Two ask at the same time.
await ana.getByLabel('Ask the room’s AI').fill('And who picks the music?');
await cy.getByLabel('Ask the room’s AI').fill('Where do we stop for lunch?');
await Promise.all([ana, cy].map((p) => p.getByRole('button', { name: 'Ask', exact: true }).click()));
await ana.waitForTimeout(1800);
await shot(ana, 'desk-5-two');
await shot(ben, 'phone-3-two');
await flat(ben, 390);
await ana.waitForFunction(() => [...document.querySelectorAll('section[aria-label="Conversation"] li')].filter((l) => /of \d+ words/.test(l.textContent!)).length === 3, null, { timeout: 20_000 });
await shot(ana, 'desk-6-three');
await shot(ben, 'phone-4-three');

// An answer as a picture, over the room.
for (const [p, name] of [[ana, 'desk'], [ben, 'phone']] as const) {
  await p.getByRole('button', { name: 'Picture' }).first().click();
  const save = p.getByRole('button', { name: 'Save it' });
  await save.waitFor();
  await p.waitForFunction(() => !document.querySelector('dialog button[disabled]'), null, { timeout: 10_000 });
  await shot(p, `${name}-8-picture`);
  if (name === 'desk') writeFileSync(join(shots, 'card.png'), Buffer.from((await p.locator('dialog canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))).split(',')[1], 'base64'));
  await p.getByRole('button', { name: 'Close' }).click();
  await save.waitFor({ state: 'detached' });
}

// Somebody whose connection breaks comes back as who they were, with their seat, and somebody who leaves is gone from the list.
for (const r of rooms.open.values()) for (const p of r.people.values()) if (p.name === 'Ana') p.out!.end();
await ana.getByText('Connecting again').waitFor();
await ana.getByText('3 of you are here').waitFor({ timeout: 10_000 });
await ana.getByText('You hold seats 41 and 402').waitFor();
await cy.waitForTimeout(400);
assert.deepEqual([...rooms.open.values()][0].people.size && [...[...rooms.open.values()][0].people.values()].map((p) => [p.name, p.on, p.both]), [['Ana', true, true], ['Ben', true, true], ['Cy', true, false]]);
assert.equal(await lit(ana), await lit(cy));
await ana.reload();
await come(ana, 'Ana', 'Come in');
await ana.getByText('3 of you are here').waitFor();
await cy.close();
await ana.getByText('2 of you are here').waitFor({ timeout: 40_000 });

// A floor that was started again has forgotten the room, but the page hasn't.
const before = await lit(ana);
for (const r of [...rooms.open.values()]) r.close();
rooms.open.clear();
await ana.getByText('2 of you are here').waitFor({ timeout: 20_000 });
await ana.waitForTimeout(1500);
assert.equal(await lit(ana), before, 'what was said is still there');
await ana.getByLabel('Ask the room’s AI').fill('Still here?');
await ana.getByRole('button', { name: 'Ask', exact: true }).click();
await ana.waitForFunction(() => [...document.querySelectorAll('section[aria-label="Conversation"] li')].filter((l) => /of \d+ words/.test(l.textContent!)).length === 4, null, { timeout: 20_000 });
await shot(ana, 'desk-7-back');

await browser.close();
rooms.close();
server.close();
assert.deepEqual(errors, []);
console.log(`ok, pictures in ${shots}`);
process.exit(0);
