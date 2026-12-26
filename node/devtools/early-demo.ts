// The live page (/live/) reading a pasted page before its question is asked, in a browser. This process answers like the
// floor, with the floor's own code for what is read early and made-up words for the rest. Nothing is downloaded.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/early-demo.ts [shots dir]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { carrying } from '../../web/src/lib/grab.ts';
import { Early } from '../src/real/early.ts';
import { OLMOE as C, Session, shared } from '../src/real/moe.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'], open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const book = readFileSync(new URL('../../web/public/carol.txt', import.meta.url), 'utf8'), from = book.indexOf('Oh! But he was a tight-fisted'), PAGE = book.slice(from, from + 1900);

const pause = (ms: number) => new Promise((go) => setTimeout(go, ms)), idsOf = (t: string) => t.split(/(?=\s)/).map((w) => [...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
const PART = 64, PART_MS = 420, INTRO = 110, seen = { early: [] as string[], chat: [] as { early?: string; left: number }[], off: false };
const heat = () => Array.from({ length: 1024 }, (_, i) => ((i * 7919) % 97 < 14 ? 3 + ((i * 31) % 9) : 0));
const early = new Early<number>({
  start: () => new Session(C), busy: () => false,
  read: async (s, tokens, enough, landed) => { for (let i = 0; i < tokens.length && !enough();) { await pause(PART_MS); const p = tokens.slice(i, i + PART); i += p.length; s.tokens.push(...p); s.pos += p.length; landed(p.length); } },
});
const machines = Array.from({ length: 6 }, (_, i) => ({ index: i, label: `seat-${i + 1}`, node: '1'.repeat(32), seats: i < 4 ? 171 : 170, calls: '1000', owedMicro: '10', paidMicro: '10', avgMs: 0.4, bad: null }));
const status = () => ({ model: { name: 'OLMoE', repo: '', revision: '', license: '', layers: 16, experts: 64, topK: 8, seats: 1024 }, phase: 'ready', step: '', error: null, upSecs: 9, machines, audit: { seats: [], checked: 1200, identical: 1200 }, proof: [], reference: null, queue: 0, served: { chats: 1, tokens: 1, ms: 1 }, tab: null, rooms: true, ...(!seen.off && { early: true }) });
const SAYS = 'Scrooge is a cold and tight-fisted man who keeps everybody at a distance. He would rather be left alone with his money than be warmed by anyone.';
const body = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); };
async function floor(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
  if (req.url === '/v1/status') return void res.writeHead(200, { ...open, 'content-type': 'application/json' }).end(JSON.stringify(status()));
  if (req.url !== '/v1/chat' && req.url !== '/v1/early') return void res.writeHead(404, { ...open, 'content-type': 'application/json' }).end('{"error":"not here"}');
  const b = await body(req), text = b.messages.at(-1).content as string, ids = idsOf(text);
  if (INTRO + ids.length > 3400) return void res.writeHead(400, { ...open, 'content-type': 'application/json' }).end(JSON.stringify({ error: `your message is ${INTRO + ids.length} tokens long, counting the few lines that go in front of it; keep it under 3400` }));
  res.writeHead(200, { ...open, 'content-type': 'text/event-stream' });
  const say = (name: string, d: unknown) => void (res.destroyed || res.write(`event: ${name}\ndata: ${JSON.stringify(d)}\n\n`));
  if (req.url === '/v1/early') {
    seen.early.push(text);
    const all = await early.read(b.id, ids, (got, part) => say('read', { got: INTRO + got, of: INTRO + ids.length, ...(part && { heat: heat() }) }), () => res.destroyed);
    say('done', { all });
    return void res.end();
  }
  let now = -1;
  const t0 = performance.now(), mind = b.early ? await early.take(b.early, ids.slice(0, -1), { say: (got) => { if (now < 0) now = got; }, gone: () => res.destroyed }) : null, all = mind ? shared(mind.tokens, ids) : 0, had = now < 0 ? all : now, left = ids.length - had;
  seen.chat.push({ early: b.early, left });
  say('start', { promptTokens: INTRO + ids.length, reused: INTRO + had, ...(had && { early: INTRO + had }), seed: b.seed, temperature: 0.7, topP: 0.9, maxNew: 200, proof: null, tab: '', machines: machines.map(({ index, label, seats, node }) => ({ index, label, seats, node })) });
  for (let n = ids.length - all; n > 0; n -= PART) { await pause(PART_MS * Math.min(1, n / PART)); say('prefill', { tokens: Math.min(PART, n), ms: PART_MS, heat: heat() }); }
  const firstMs = performance.now() - t0, words = SAYS.split(/(?=\s)/);
  for (const [i, t] of words.entries()) { say('token', { i: i + 1, id: i, text: t, ms: 60, pass: [0, 1], e: Array.from({ length: 16 }, (_, l) => Array.from({ length: 8 }, (_, k) => (k * 8 + l + i) % 64)), m: Array.from({ length: 16 }, () => new Array(8).fill(i % 6)), c: machines.map(() => i * 21), a: [i, i] }); await pause(40); }
  say('done', { tokens: words.length, stopped: !text.includes('at length'), fingerprint: 'a'.repeat(64), ms: 3000, firstMs, tokPerSec: 16, passes: 28, right: 0, promptTokens: INTRO + ids.length, reused: INTRO + had, checked: 64, identical: 64, machines, proof: null });
  res.end();
}
const server = createServer((req, res) => void floor(req, res));
await new Promise<void>((go) => server.listen(3979, '127.0.0.1', go));

const errors: string[] = [], browser = await engine.launch();
async function visit(phone = false, brought = '') {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, ...(process.env.ENGINE === 'firefox' ? {} : { isMobile: phone }) });
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|script tag|status of 400/.test(m.text())) errors.push(m.text()); });
  if (brought) await p.addInitScript((n: string) => { if (!window.name) window.name = n; }, brought);
  await p.goto(`${SITE}/live/${brought ? '?page' : ''}`);
  await p.getByPlaceholder(brought ? 'Ask about this page' : 'Ask, or paste').waitFor();
  return p;
}
const shot = async (p: any, name: string) => { await p.getByLabel('Your message').scrollIntoViewIfNeeded(); await p.screenshot({ path: join(shots, `early-${name}.png`) }); };
const Q = '\n\nWhat kind of person is Scrooge? Answer in two sentences.';

for (const phone of [false, true]) {
  const p = await visit(phone), box = p.getByLabel('Your message'), as = phone ? 'phone' : 'desk';
  seen.early.length = seen.chat.length = 0;
  await box.fill('What is a quorum?');
  await pause(900);
  assert.equal(seen.early.length, 0, 'a short question is left alone');
  await box.fill(PAGE);
  await p.getByText('Reading it already').waitFor();
  await pause(1300);
  await shot(p, `${as}-1-reading`);
  await p.getByText('It has read this.').waitFor();
  assert.equal(seen.early.length, 1);
  await shot(p, `${as}-2-read`);
  await box.press('End');
  await box.pressSequentially(Q.slice(2, 24), { delay: 20 });
  await box.fill(PAGE + Q);
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByText('Scrooge is a cold').waitFor();
  await p.getByText(/tokens before you asked/).waitFor();
  const c = seen.chat.at(-1)!;
  assert.ok(c.early && c.left <= 14, JSON.stringify(c));
  assert.equal(await p.getByText('It has read this.').count(), 0);
  await shot(p, `${as}-3-answered`);
  console.log(as, await p.locator('[data-turn] p').last().innerText().then((t: string) => t.replace(/\s*\n\s*/g, ' · ')));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
  // Asked in the middle of it: what is read so far counts.
  await box.fill(PAGE.toUpperCase());
  await p.getByText(/Reading it already/).waitFor();
  await pause(700);
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByText(/tokens before you asked/).nth(1).waitFor();
  assert.ok(seen.chat.at(-1)!.left > 60, JSON.stringify(seen.chat.at(-1)));
  // Longer than the model has room for, and an answer that was cut off.
  await box.fill(book.slice(0, 40_000));
  await p.getByText('The model reads 3,400 at a time, about five pages.').waitFor();
  assert.equal((await box.inputValue()).length, 40_000, 'nothing is cut off behind their back');
  await shot(p, `${as}-4-too-long`);
  await box.fill('Tell me about him at length.');
  assert.equal(await p.getByText('The model reads 3,400').count(), 0);
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  const more = p.getByRole('button', { name: 'Go on' });
  await more.waitFor();
  await more.scrollIntoViewIfNeeded();
  await p.screenshot({ path: join(shots, `early-${as}-5-cut.png`) });
  await more.click();
  await p.getByText('Go on from where you stopped.').waitFor();
  await p.getByRole('button', { name: 'Ask', exact: true }).waitFor();
  assert.equal(await more.count(), 0, 'and this one ended by itself');
  await p.close();
}
// A long page brought by the button: the part a question is about is looked out and read while it is typed, and nothing is read twice.
for (const phone of [false, true]) {
  seen.early.length = seen.chat.length = 0;
  const p = await visit(phone, carrying('A Christmas Carol', 'www.gutenberg.org', book.slice(0, 60_000))), box = p.getByLabel('Your message'), as = phone ? 'phone' : 'desk';
  await p.getByText('It has read how the page begins').waitFor({ timeout: 60_000 });
  await shot(p, `${as}-6-page`);
  await box.pressSequentially('What did the nephew say about keeping Christmas?', { delay: 130 });
  const parts = seen.early.slice(1);
  assert.ok(parts.length >= 2 && !parts[0].includes('Question:'), `${parts.length} parts`);
  for (let i = 1; i < parts.length; i++) assert.ok(parts[i].startsWith(parts[i - 1].trimEnd()), `part ${i} goes on from the one before`);
  await p.getByText('It has read the part you ask about.').waitFor({ timeout: 60_000 });
  await shot(p, `${as}-7-part`);
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByText('Scrooge is a cold').waitFor();
  assert.ok(seen.chat.at(-1)!.early && seen.chat.at(-1)!.left <= 14, JSON.stringify(seen.chat));
  // The next one is asked before all of its part is read.
  await box.pressSequentially('And how much coal did the clerk have for his fire?', { delay: 60 });
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByText('Scrooge is a cold').nth(1).waitFor({ timeout: 60_000 });
  const c = seen.chat.at(-1)!;
  assert.ok(c.early && c.left > 14, JSON.stringify(c));
  await shot(p, `${as}-8-next`);
  console.log(as, 'page', seen.early.length, 'readings, left at Ask', seen.chat.map((x) => x.left).join(' and '));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
  await p.close();
}
seen.off = true;
seen.early.length = 0;
const old = await visit();
await old.getByLabel('Your message').fill(PAGE);
await pause(600);
assert.equal(seen.early.length, 0, 'a floor that cannot do it is not asked to');
await old.close();
assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log(`fine, pictures in ${shots}`);
