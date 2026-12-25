// The page where somebody sits in without a wallet (/sit/), end to end in a browser and with nothing downloaded: this
// process reads the book out loud, its seats are of the real size with made-up weights, and Hugging Face's name answers here.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next dev -p 3977)      then      npx tsx devtools/sit-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { Guests, type GuestsOptions } from '../src/real/guests.ts';
import { LocalExperts, OLMOE as C, expertLeaf, seatCount } from '../src/real/moe.ts';
import { Noise, published } from './noise.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];
const REAL = '15d884bc77f7db4b227319a0b7019b80dfd88d328b95ebb771d4532dc8bb0842', MINE = [926, 927];

const source = new Noise(), arena = new Arena(), own = new LocalExperts(arena, C), total = seatCount(C);
await own.load(source, MINE);
const leaves = Array.from({ length: total }, (_, s) => (MINE.includes(s) ? expertLeaf(arena, own.held.get(s)!) : Buffer.alloc(32, s % 251))), root = Buffer.from(merkleTree(leaves).root).toString('hex'), files = await published(source, MINE);

// Words cut the way a tokenizer cuts them: most whole, the long ones in two.
const text = readFileSync(new URL('../src/real/carol.txt', import.meta.url), 'utf8').slice(0, 12_000), pieces = [...text.matchAll(/\n+|[^\S\n]*[^\s]+/g)].flatMap(([w]) => (w.trim().length > 7 ? [w.slice(0, 5), w.slice(5)] : [w]));
let busy = false, wrong = false, read = 0;
const options: GuestsOptions = {
  title: 'A Christmas Carol', tokens: pieces.map((_, i) => i), say: () => (t) => pieces[t], busy: () => busy, seats: total,
  read: async (tokens, _first, note) => {
    const x = quantBatch(tokens.map((t) => Float64Array.from({ length: C.hidden }, (_, i) => Math.sin((i + 1) * (t + 1)))), C.hidden), jobs = MINE.flatMap((seat) => tokens.flatMap((t, tok) => ((t * 7 + seat) % 5 < 2 ? [{ seat, tok }] : [])));
    const outs = own.answer(x, jobs);
    if (wrong) outs[0][0] += 1;
    note(x, jobs, outs);
    read += tokens.length;
  },
};
const guests = new Guests(options);
await guests.warm(40);
read = 0;

const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body = async (req: AsyncIterable<Buffer>) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); };
const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
  if (req.url === '/v1/sit') {
    const { seat } = await body(req);
    res.writeHead(200, { ...open, 'content-type': 'text/event-stream' });
    const leave = guests.join({ event: (name: string, d: unknown) => void res.write(`event: ${name}\ndata: ${JSON.stringify(d)}\n\n`), end: () => void res.end() } as never, seat);
    return void res.on('close', leave);
  }
  if (req.url === '/v1/sat') { const { id, got } = await body(req), r = guests.take(id, got); return void res.writeHead(r ? 200 : 404, { ...open, 'content-type': 'application/json' }).end(JSON.stringify(r ?? { error: 'gone' })); }
  res.writeHead(200, { ...open, 'content-type': 'application/json' }).end('{}');
});
await new Promise<void>((go) => server.listen(3979, '127.0.0.1', go));

const errors: string[] = [], browser = await engine.launch(), until = async (what: string, ok: () => boolean) => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited for ${what}`); };
async function visit(path: string, phone = false) {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, ...(process.env.ENGINE === 'firefox' ? {} : { isMobile: phone }) });
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.route('**/olmoe.prints', (r: any) => r.fulfill({ status: 200, body: Buffer.concat(leaves) }));
  // The root on Solana is of the published weights. These are made up, so the page is given theirs.
  await p.route('**/_next/static/**', async (r: any) => { const got = await r.fetch(), js = await got.text(); return js.includes(REAL) ? r.fulfill({ response: got, body: js.replaceAll(REAL, root) }) : r.fulfill({ response: got }); });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length' };
  await p.route('https://huggingface.co/**', async (r: any) => {
    const range = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range ?? '');
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('.json')) return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: files.index });
    await new Promise((go) => setTimeout(go, 150));
    const a = Number(range?.[1] ?? 0), b = Math.min(Number(range?.[2] ?? files.file.length - 1), files.file.length - 1);
    await r.fulfill({ status: 206, headers: { ...cors, 'content-range': `bytes ${a}-${b}/${files.file.length}` }, body: files.file.subarray(a, b + 1) });
  });
  await p.goto(SITE + path);
  return p;
}
const figure = async (p: any, i: number) => Number(((await p.locator('aside dd').nth(i).textContent()) as string).replace(/\D/g, ''));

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
writePicture: { const png = await p.locator('canvas[role=img][aria-label^="The last lines"]').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png')); (await import('node:fs')).writeFileSync(join(shots, 'sit-3-picture.png'), Buffer.from(png.split(',')[1], 'base64')); break writePicture; }

// Somebody asks the demo something: the book waits, and goes on after.
busy = true;
await p.getByText('Somebody asked it a question.').waitFor({ timeout: 8000 });
busy = false;
await p.getByText('You’re in.').waitFor({ timeout: 8000 });

// A connection that breaks comes back on the same seat, and the counts go on.
const at = await figure(p, 0), sat = guests.sat;
server.closeAllConnections();
await until('it to come back', () => guests.around === 1);
await until('it to answer again', () => guests.sat === sat + 1);
await p.waitForTimeout(3000);
assert.ok((await figure(p, 0)) > at);

// An answer of ours that is wrong shows as one that differs.
wrong = true;
await until('one that differs', () => guests.answered > guests.same);
wrong = false;
await p.waitForTimeout(1500);
assert.ok((await figure(p, 1)) < (await figure(p, 0)));
await p.close();
await until('it to be gone', () => guests.around === 0);
const quiet = read;
await new Promise((r) => setTimeout(r, 2500));
assert.equal(read, quiet, 'nothing is read to an empty room');

// A friend's link, on a phone.
const q = await visit('/sit/?by=300', true);
await q.getByText('Your friend sat in seat 300.').waitFor();
await q.getByRole('button', { name: /^Take seat 92[67]$/ }).click();
await q.getByText('You’re in.').waitFor({ timeout: 20_000 });
await q.waitForTimeout(12_000);
await q.screenshot({ path: join(shots, 'sit-4-phone.png') });
await q.screenshot({ path: join(shots, 'sit-4-phone-full.png'), fullPage: true });
assert.equal(await q.evaluate(() => document.documentElement.scrollWidth), 390, 'nothing sticks out on a phone');

// A seat the book hardly calls says so, and there is a way to a busier one.
const r = await visit('/sit/?seat=300');
await r.getByText('Seat 300 is a quiet one').waitFor();
await r.screenshot({ path: join(shots, 'sit-5-quiet.png') });
await r.getByRole('link', { name: 'Take a busier one' }).click();
await r.getByRole('button', { name: /^Take seat 92[67]$/ }).waitFor();
console.log(`${guests.answered} calls answered by guests, ${guests.same} the same. Pictures in ${shots}`);
assert.deepEqual(errors.filter((e) => !/ERR_|Failed to load|NetworkError|access control|connection was lost/i.test(e)), []);
await browser.close();
guests.close();
server.closeAllConnections();
server.close();
