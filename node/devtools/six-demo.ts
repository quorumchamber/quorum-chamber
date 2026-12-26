// The page of the 600 experts (/600/) end to end in a browser, with nothing downloaded: this process answers like the floor
// and like Hugging Face, and every expert is of GLM-5.2's size with made-up weights.
//
//   (cd ../web && NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 NEXT_PUBLIC_GLM_FILES=http://localhost:3979/glm npx next dev -p 3977)      then      npx tsx devtools/six-demo.ts [shots dir]
//
// ENGINE=webkit for Safari's engine. Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { cors, json } from '../src/http.ts';
import { widen } from '../src/glm/checkpoint.ts';
import { GLM_EXPERT, packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, encodeInput, vectorBytes } from '../src/glm/runtime.ts';
import { leafHash } from '../src/model/merkle.ts';
import { Crowd, crowdDoor } from '../src/real/crowd.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

const { hidden, inter } = GLM_EXPERT, LAYERS = 75, TOP = 8, one = hidden * inter * 2;
// Half-width floats, a small ordinary spread: sign and seven bits at random under an exponent a real weight has.
const raw = Buffer.alloc(one * 3);
for (let i = 0, s = 9; i < raw.length; i += 2) { s = (Math.imul(s, 1664525) + 1013904223) | 0; raw.writeUInt16LE(((s >>> 16) & 0x8000) | ((118 + ((s >>> 9) & 3)) << 7) | ((s >>> 11) & 127), i); }
const part = (k: number) => widen(new Uint8Array(raw.subarray(k * one, (k + 1) * one))), blob = packExpert(part(0), part(1), part(2), GLM_EXPERT), run = new GlmRuntime('GLM-5.2');
run.sit(0, blob);
const experts = Array.from({ length: LAYERS * TOP }, (_, i) => (i % TOP) * 31 + Math.floor(i / TOP) % 30), asked = Array.from({ length: LAYERS }, (_, l) => encodeInput(Float64Array.from({ length: hidden }, (_, i) => Math.sin((i + 1) * (l + 1)))));
const right = asked.map((x) => createHash('sha256').update(run.answer([0], x)!).digest().subarray(0, 8)), names = ['JAE', '---', 'QRM', 'M7K', '---', 'LEO', 'ANA', 'BOB', '---', 'GLM', 'ZOE'];
const file = { text: 'A quorum is the minimum number of', word: 'members', first: 3, per: 256, layers: LAYERS, top: TOP, vector: vectorBytes(), experts: Buffer.from(experts).toString('base64'), right: Buffer.concat(experts.map((_, i) => right[Math.floor(i / TOP)])).toString('base64'), run: null };
const FILLED = Number(process.env.FILLED ?? 0), start = Array.from({ length: 600 }, (_, i) => (i < FILLED ? names[(i * 7) % names.length] : '   ')).join('');
let crowd = new Crowd(file, Buffer.concat(asked), start), broken = false;

const tensors: Record<string, object> = {}, map: Record<string, string> = {};
experts.forEach((e, i) => ['gate', 'up', 'down'].forEach((m, k) => { const name = `model.layers.${3 + Math.floor(i / TOP)}.mlp.experts.${e}.${m}_proj.weight`; map[name] = 'all.safetensors'; tensors[name] = { dtype: 'BF16', shape: k === 2 ? [hidden, inter] : [inter, hidden], data_offsets: [k * one, (k + 1) * one] }; }));
const head = Buffer.from(JSON.stringify(tensors)), size = Buffer.alloc(8);
size.writeBigUInt64LE(BigInt(head.length));
const whole = Buffer.concat([size, head, raw]), prints = Buffer.alloc(19_200 * 32, 7);
experts.slice(FILLED, FILLED + 12).forEach((e, i) => { const seat = Math.floor((FILLED + i) / TOP) * 256 + e; leafHash(seat, blob).copy(prints, seat * 32); });

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  if (cors(req, res)) return;
  const path = req.url!;
  if (path === '/glm/model.safetensors.index.json') return json(res, 200, { weight_map: map });
  if (path === '/glm/all.safetensors') {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')!, [a, b] = [Number(m[1]), Number(m[2])];
    res.writeHead(206, { 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${whole.length}` });
    // Slowly enough that the page can be looked at while it loads.
    for (let at = a; at <= b; at += 1 << 21) { res.write(whole.subarray(at, Math.min(b + 1, at + (1 << 21)))); if (b - a > 1e6) await new Promise((ok) => setTimeout(ok, 90)); }
    return void res.end();
  }
  if (broken && path.startsWith('/v1/600')) return json(res, 503, { error: 'away' });
  if (!(await crowdDoor(req, res, path, crowd))) json(res, 404, { error: 'not here' });
});
await new Promise<void>((ok) => server.listen(3979, '127.0.0.1', ok));

const errors: string[] = [], browser = await engine.launch();
async function visit(phone: boolean, path = '/600/') {
  const p = await browser.newPage({ viewport: phone ? { width: 390, height: 664 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone });
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|503/.test(m.text())) errors.push(m.text()); });
  await p.route('**/glm-5.2.prints', (r: any) => r.fulfill({ status: 200, body: prints }));
  await p.goto(`${SITE}${path}`);
  return p;
}
for (const phone of [false, true]) {
  crowd = new Crowd(file, Buffer.concat(asked), start);
  const at = (name: string) => join(shots, `${phone ? 'phone' : 'desk'}-${name}.png`), p = await visit(phone), first = FILLED, spot = `expert ${experts[first]} of layer ${3 + Math.floor(first / TOP)}`;
  await p.getByText(FILLED ? `${FILLED} of 600 answered.` : 'Nobody has answered yet.', { exact: false }).waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: at('1-open'), fullPage: true });
  await p.getByRole('button', { name: 'Take an expert' }).click();
  await p.getByText(`You have ${spot}.`).waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: at('2-reads') });
  await p.getByText(`Your browser answered for ${spot}.`).waitFor({ timeout: 60_000 });
  assert.equal(crowd.done, FILLED + 1);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: at('3-did') });
  assert.ok(await p.getByRole('button', { name: 'Sign it' }).evaluate((b: Element) => { const r = b.getBoundingClientRect(); return r.top > 90 && r.bottom < innerHeight; }), 'the place for the initials is in view');
  await p.getByLabel('Leave your initials on it').fill('kkk');
  await p.getByRole('button', { name: 'Sign it' }).click();
  await p.getByText('Those three can’t go on the board', { exact: false }).waitFor();
  await p.getByLabel('Leave your initials on it').fill('j-h7x');
  await p.getByRole('button', { name: 'Sign it' }).click();
  await p.getByText('Your initials are on the board.').waitFor();
  assert.equal(crowd.kept.slice(first * 3, first * 3 + 3), 'JH7');
  await p.waitForTimeout(700);
  await p.screenshot({ path: at('4-signed'), fullPage: true });
  const url = await p.locator('#picture canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'));
  (await import('node:fs')).writeFileSync(at('picture'), Buffer.from(url.split(',')[1], 'base64'));
  // The post carries the link of this expert, and whoever opens it is told whose it was.
  if (!phone) {
    await p.evaluate(() => { window.open = (u) => { (window as any).opened = String(u); return null; }; });
    await p.getByRole('button', { name: 'Post it' }).click();
    await p.waitForFunction(() => (window as any).opened);
    assert.ok(decodeURIComponent(await p.evaluate(() => (window as any).opened)).endsWith(`https://quorumchamber.com/600/${first}/`));
  }
  const f = await visit(phone, `/600/?after=${first}`);
  await f.getByText(`JH7’s browser ran ${spot}.`).waitFor();
  assert.equal(await f.locator('[data-sent]').count(), 1);
  await f.screenshot({ path: at('6-friend') });
  await f.goto(`${SITE}/600/?after=599`);
  await f.getByText('of 600 answered.', { exact: false }).waitFor();
  assert.equal(await f.getByText('browser ran expert').count(), 0);
  await f.close();
  await p.getByRole('button', { name: 'Take another' }).last().click();
  await p.getByText(`Your browser answered for expert ${experts[first + 1]} of layer`, { exact: false }).waitFor({ timeout: 60_000 });
  assert.equal(crowd.done, FILLED + 2);
  // A second visit still knows which ones were ours.
  await p.reload();
  await p.getByText(`${FILLED + 2} of 600 answered.`, { exact: false }).waitFor();
  assert.equal(await p.locator('[role=img] [data-is="mine"]').count(), 2);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out');
  // Told to keep going, a computer takes the next ones by itself and signs them. A phone isn't offered that.
  await p.getByRole('button', { name: 'Take an expert' }).click();
  await p.getByText('Your browser has answered for 3 of the 600.', { exact: false }).waitFor({ timeout: 60_000 });
  assert.equal(await p.getByRole('button', { name: 'Keep going' }).count(), phone ? 0 : 1);
  if (!phone) {
    await p.getByRole('button', { name: 'Keep going' }).click();
    await p.getByText('experts answered, 150 MB read', { exact: false }).waitFor({ timeout: 60_000 });
    await p.waitForTimeout(1900);
    await p.screenshot({ path: at('7-going') });
    await p.getByRole('button', { name: 'Stop after this one' }).click();
    await p.getByText('Your browser has answered for 6 of the 600.', { exact: false }).waitFor({ timeout: 60_000 });
    await p.waitForTimeout(2500);
    assert.equal(crowd.done, FILLED + 6);
    assert.equal(crowd.kept.slice(first * 3, first * 3 + 18), 'JH7'.repeat(6));
    await p.screenshot({ path: at('8-kept'), fullPage: true });
  }
  const now = crowd.done;
  if (!phone) {
    // One of our own checks answers like anybody and leaves the board as it was.
    const t = await visit(false, '/600/?test');
    await t.getByRole('button', { name: 'Take an expert' }).click();
    await t.getByRole('heading', { name: /^Your browser answered for/ }).waitFor({ timeout: 60_000 });
    assert.equal(crowd.done, now);
    broken = true;
    await t.getByRole('button', { name: 'Take another' }).first().click();
    await t.getByText('The board can’t be reached right now.', { exact: false }).waitFor();
    broken = false;
    await t.close();
  }
  // The front page shows the same board and leads here.
  await p.goto(`${SITE}/`);
  await p.locator('#word').scrollIntoViewIfNeeded();
  await p.getByText(`${now} are in, and the next one is at layer`, { exact: false }).waitFor();
  await p.waitForTimeout(1600);
  await p.locator('#word').screenshot({ path: at('5-home') });
  await p.locator('#word').getByRole('link', { name: 'Take an expert' }).click();
  await p.waitForURL('**/600/');
  await p.close();
  console.log(phone ? 'phone fine' : 'desktop fine');
}
assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log(shots);
process.exit(0);
