// The live page (/live/) with a seat in the asker's own tab, end to end in a browser and with nothing downloaded: this
// process answers like the floor, its seats are of the real size with made-up weights, and Hugging Face's name answers here.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/own-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { quantBatch } from '../src/real/arena.ts';
import { OLMOE as C, type ExpertCall } from '../src/real/moe.ts';
import { MOST_OWN, Own, ownFrom } from '../src/real/own.ts';
import { madeUp, room } from './sit-room.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

// Four seats are called often and are here; every other call goes to a seat that nobody would pick.
const SEATS = [402, 41, 394, 380], OFTEN = [0.5, 0.46, 0.42, 0.38], made = await room(SEATS), open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const ANSWERS = [
  'Cats purr for more than one reason. A **calm** cat purrs while it rests, and a mother purrs so that her kittens can find her in the dark. Some cats also purr when they are hurt or afraid, and it may help them to settle. The sound comes from muscles in the throat that move many times a second while the cat breathes in and out.',
  'Tides follow the moon. Its pull raises the sea on the side that faces it, and the turning earth carries every coast through that bulge twice a day. The sun pulls as well, about half as much, so when both stand in a line the water climbs higher than usual, and a week later, with the two at a right angle, it hardly moves at all. The shape of a bay can make all of this larger, or hide it.',
];
let seed = 7;
const dice = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const tokensOf = (text: string) => [...text.matchAll(/\s*[^\s]+/g)].flatMap(([w]) => (w.length > 9 ? [w.slice(0, 5), w.slice(5)] : [w])).map((t) => {
  const e = Array.from({ length: C.layers }, () => new Set<number>());
  SEATS.forEach((s, i) => { if (dice() < OFTEN[i]) e[Math.floor(s / C.experts)].add(s % C.experts); });
  e.forEach((l, i) => { while (l.size < C.topK) { const x = Math.floor(dice() * C.experts); if (!SEATS.includes(i * C.experts + x)) l.add(x); } });
  return { t, e: e.map((l) => [...l].sort((x, y) => x - y)) };
});
const kept = ANSWERS.map(tokensOf), now = { wrong: false, full: false, asked: [] as { seed: string; own?: number[]; said: number }[] };

const machines = Array.from({ length: 6 }, (_, i) => ({ index: i, label: `seat-${i + 1}`, node: '11111111111111111111111111111111', seats: i < 4 ? 171 : 170, calls: '1000', owedMicro: '10', paidMicro: '10', avgMs: 0.4, bad: null }));
const status = { model: { name: 'OLMoE', repo: '', revision: '', license: '', layers: 16, experts: 64, topK: 8, seats: 1024 }, phase: 'ready', step: '', error: null, upSecs: 9, machines, audit: { seats: [], checked: 1200, identical: 1200 }, proof: [], reference: null, queue: 0, served: { chats: 1, tokens: 1, ms: 1 }, tab: null, second: null, reading: null, guests: null, rooms: true, own: MOST_OWN };
const body = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); };
async function floor(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
  if (req.url === '/v1/status') return void res.writeHead(200, { ...open, 'content-type': 'application/json' }).end(JSON.stringify(status));
  if (req.url !== '/v1/chat') return void res.writeHead(404, { ...open, 'content-type': 'application/json' }).end('{"error":"not here"}');
  const b = await body(req), seats = ownFrom(C, b.own), own = new Own(seats ?? []), which = b.messages.length > 1 ? 1 : 0;
  now.asked.push({ seed: b.seed, own: seats, said: b.messages.length });
  if (now.full) return void res.writeHead(503, { ...open, 'content-type': 'application/json' }).end('{"error":"The chamber is full right now. Try again in a moment."}');
  res.writeHead(200, { ...open, 'content-type': 'text/event-stream' });
  const say = (name: string, d: unknown) => void res.write(`event: ${name}\ndata: ${JSON.stringify(d)}\n\n`);
  say('start', { promptTokens: 20, reused: 12, seed: b.seed, temperature: 0.7, topP: 0.9, maxNew: 200, proof: null, tab: '', machines: machines.map(({ index, label, seats: n, node }) => ({ index, label, seats: n, node })), ...(seats && { own: seats }) });
  say('prefill', { tokens: 8, ms: 300, heat: new Array(1024).fill(0) });
  const call = own.hear((async (_l, x, jobs) => made.own.answer(x, jobs, now.wrong)) as ExpertCall);
  for (const [i, { t, e }] of kept[which].entries()) {
    await new Promise((go) => setTimeout(go, 55));
    const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, k) => Math.sin((k + 1) * (i + 1)))], C.hidden);
    for (const s of SEATS) if (e[Math.floor(s / 64)].includes(s % 64)) await call(Math.floor(s / 64), x, [{ seat: s, tok: 0 }] as never);
    const calls = own.of();
    // Not the bits our machines had: the tab must not take credit for these.
    if (now.wrong) calls.forEach((c) => (c[2] = '0'.repeat(16)));
    say('token', { i: i + 1, id: i, text: t, ms: 70, pass: [0, 1], e, m: e.map((l) => l.map((v) => Math.min(5, Math.floor(v / 11)))), c: machines.map(() => (i + 1) * 21), a: [i, i], ...(calls.length && { own: calls }) });
  }
  say('done', { tokens: kept[which].length, fingerprint: which ? 'b'.repeat(64) : 'a'.repeat(64), ms: 4000, firstMs: 400, tokPerSec: 12.1, passes: 40, right: 0, promptTokens: 20, reused: 12, checked: 64, identical: 64, machines, proof: null });
  res.end();
}
const server = createServer((req, res) => void floor(req, res));
await new Promise<void>((go) => server.listen(3979, '127.0.0.1', go));

// The page writes the root out, and here its code has another one than the page that was sent: React draws that part again and says so.
const errors: string[] = [], swapped = (t: string) => t.includes(made.root) || t.startsWith('Encountered a script tag'), browser = await engine.launch();
async function visit(phone = false) {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, ...(process.env.ENGINE === 'firefox' ? {} : { isMobile: phone }) });
  p.on('pageerror', (e: Error) => { if (!swapped(e.message)) errors.push(e.message); });
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|503/.test(m.text()) && !swapped(m.text())) errors.push(m.text()); });
  await madeUp(p, made);
  await p.goto(`${SITE}/live/`);
  return p;
}
const ask = async (p: any, q: string) => { await p.getByLabel('Your message').fill(q); await p.getByRole('button', { name: 'Ask', exact: true }).click(); };
const box = (p: any) => p.getByRole('region', { name: 'Work on this answer in your browser' });
const lit = (p: any) => p.locator('[data-turn] span[style*="color"]').count() as Promise<number>;

for (const phone of [false, true]) {
  const at = (name: string) => join(shots, `${phone ? 'phone' : 'desk'}-${name}.png`), p = await visit(phone);
  now.asked = [];
  await p.getByRole('button', { name: 'Ask', exact: true }).waitFor();
  await p.getByText('Chamber ready').waitFor();
  await ask(p, 'Why do cats purr?');
  const put = p.getByRole('button', { name: /^Put seat \d+ in this tab$/ });
  await put.waitFor({ timeout: 20_000 });
  const seat = Number((await put.textContent())!.replace(/\D/g, '')), before = await p.locator('[data-turn="1"] p').first().textContent();
  assert.ok(SEATS.includes(seat), `seat ${seat}`);
  assert.equal(await lit(p), 0);
  await put.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await p.screenshot({ path: at('1-offer') });
  await put.click();
  await p.getByText(/^Reading seat/).waitFor();
  await p.getByText('The same answer is being written again.', { exact: false }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(2600);
  await p.screenshot({ path: at('2-again') });
  const top = await p.locator('[data-turn="1"] p').first().evaluate((e: Element) => e.getBoundingClientRect().top);
  assert.ok(top > 60 && top < (phone ? 844 : 900) * 0.7, `the words are at ${top}`);
  await p.getByRole('heading', { name: /^Your browser worked on (all \d+|\d+ of these \d+) words$/ }).waitFor({ timeout: 20_000 });
  await p.getByRole('link', { name: 'See it as a picture' }).waitFor({ timeout: 20_000 });
  await p.waitForTimeout(700);
  await p.screenshot({ path: at('3-did') });
  assert.equal(await p.locator('[data-turn="1"] p').first().textContent(), before, 'the same answer');
  assert.deepEqual(now.asked.map(({ own, said }) => [own, said]), [[undefined, 1], [[seat], 1]]);
  assert.equal(now.asked[0].seed, now.asked[1].seed);
  assert.match((await box(p).textContent())!, /matched our machines to the byte every time/);
  const one = await lit(p);
  assert.ok(one > 10, `${one} tokens in color`);
  // The next question goes to the seat too, and its words are in color while they come.
  await ask(p, 'And what makes the tides?');
  await p.waitForTimeout(1600);
  await p.screenshot({ path: at('4-next') });
  await p.locator('[data-turn="3"]').getByRole('link', { name: 'See it as a picture' }).waitFor({ timeout: 20_000 });
  assert.deepEqual(now.asked[2].own, [seat]);
  assert.equal(now.asked[2].said, 3);
  // A full chamber says so and leaves the answer and its colors alone. The seat has come by then, and helps with the next one.
  const words = await p.locator('[data-turn="3"] p').first().textContent(), more = p.getByRole('button', { name: /^Add seat \d+ for \d+ more words?$/ });
  now.full = true;
  await more.click();
  await p.getByText('The chamber is full right now.', { exact: false }).waitFor({ timeout: 20_000 });
  assert.equal(await p.locator('[data-turn="3"] p').first().textContent(), words);
  now.full = false;
  await more.click();
  await p.waitForFunction(() => !document.querySelector('[data-turn="3"] section button[disabled]'), null, { timeout: 30_000 });
  await p.waitForTimeout(900);
  assert.equal(now.asked.at(-1)!.own!.length, 3);
  await p.screenshot({ path: at('5-more') });
  const pic = p.locator('#picture');
  await pic.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await p.screenshot({ path: at('6-picture') });
  const png = await pic.locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'));
  writeFileSync(at('7-card'), Buffer.from(png.split(',')[1], 'base64'));
  if (phone) assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
  await p.close();
}

// Answers that are off by a bit get no color, and the page says how many matched.
const p = await visit();
await p.getByText('Chamber ready').waitFor();
now.wrong = true;
await ask(p, 'Why do cats purr?');
await p.getByRole('button', { name: /^Put seat/ }).click({ timeout: 20_000 });
await p.waitForFunction(() => !document.querySelector('section[aria-label^="Work on"] button[disabled]') && !document.body.textContent!.includes('Reading seat'), null, { timeout: 30_000 });
await p.waitForTimeout(700);
assert.equal(await lit(p), 0, 'no color for a wrong answer');
await p.close();

await browser.close();
server.close();
assert.deepEqual(errors, []);
console.log(`ok, pictures in ${shots}`);
process.exit(0);
