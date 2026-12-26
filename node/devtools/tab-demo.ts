// Seats of the live demo's model in a browser tab, end to end on a local validator (127.0.0.1 only): experts of the real size
// with made-up weights, a wallet that signs once, a page that reads and checks them, and the house that asks it again about
// answers it already has and pays its own price. Then a computer without a wallet shows its code, and a phone signs for it.
// Nothing is downloaded: Hugging Face's name answers from this process. The code is read by macOS, so this runs on a Mac.
//
//   (cd ../web && npx next dev -p 3941)      then      npx tsx devtools/tab-demo.ts [shots dir]      (ENGINE=webkit for Safari's, PHONE=1 to hold the seats on a phone)
//
// Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { ins, pda } from '../src/chain/program.ts';
import { sendIxs } from '../src/chain/send.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { LocalExperts, OLMOE as C, expertLeaf, seatCount } from '../src/real/moe.ts';
import { Refused, refusal } from '../src/openai.ts';
import { openSecond } from '../src/real/second.ts';
import { Relay } from '../src/relay/relay.ts';
import { TOKENS_A_DAY } from '../src/real/floor-server.ts';
import { SeatLane } from '../src/seat/key.ts';
import { Near, Noise, published } from './noise.ts';
import { localRelay, localRpc, standIn, testChain, until } from './testchain.ts';

const SITE = process.env.SITE ?? 'http://localhost:3941', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];
const PHONE = process.env.PHONE === '1';
/** KEY=64 stops where the tab has its key, and takes its picture: so many seats, all read and open. */
const KEY_OF = Number(process.env.KEY ?? 2);
const U = 1_000_000n, MODEL = 3, CHAIN_PRICE = 1n, HOUSE_PRICE = 100n * U;

/** What a phone's camera would read off the page: the code's own squares, sampled from the picture and decoded by macOS. */
async function readCode(page: any): Promise<string> {
  const png = join(shots, 'code.png');
  await page.locator('svg[aria-label^="A code"]').screenshot({ path: png });
  const swift = `import AppKit; import CoreImage
let i = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let d = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
print((d.features(in: i).first as? CIQRCodeFeature)?.messageString ?? "")`;
  const file = join(shots, 'code.swift');
  writeFileSync(file, swift);
  return execFileSync('swift', [file, png], { encoding: 'utf8' }).trim();
}

async function main() {
  const { conn, admin, holder: fund, pay, usdc, stop } = await testChain(CHAIN_PRICE), holder = await fund(1, 80_500n), house = await fund(1, 0n);
  await pay(house.publicKey, 5n);
  const total = seatCount(C), from = holder.publicKey.toBytes().slice(0, 4).reduce((n, b, i) => n + b * 256 ** i, 0) % total, mine = Array.from({ length: KEY_OF }, (_, i) => (from + i) % total).sort((a, b) => a - b);
  const source = new Noise(), arena = new Arena(), own = new LocalExperts(arena, C);
  await own.load(source, mine);
  const leaves = Array.from({ length: total }, (_, s) => (mine.includes(s) ? expertLeaf(arena, own.held.get(s)!) : Buffer.alloc(32, s % 251))), files = await published(source, mine);
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: MODEL, name: C.name, weightsRoot: merkleTree(leaves).root, layers: C.layers, denseLayers: 0, experts: C.experts, topK: C.topK, hidden: C.hidden, expertBytes: moeSeatBytes(C) })], [admin]);

  const relay = new Relay(), relayUrl = await relay.listen(), errors: string[] = [];
  // A profile on disk, as people have: Safari's private windows forget what a page kept as soon as it is left.
  const browser = await engine.launchPersistentContext(mkdtempSync(join(tmpdir(), 'quorum-profile-')), { viewport: PHONE ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: PHONE, isMobile: PHONE, deviceScaleFactor: 2, reducedMotion: 'reduce' }), page = await browser.newPage();
  let refuse = true, pieces = 0, announced = 0;
  const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length' };
  /** A page whose chain, relay, model files and list of holders are all in this process. */
  const dress = async (page: any) => {
    page.on('pageerror', (e: Error) => errors.push(e.message));
    page.on('console', (m: { type(): string; text(): string; location(): { url: string } }) => { if (m.type() === 'error' && !m.location().url.endsWith('/v1/key')) errors.push(m.text()); });
    await localRpc(page);
    await localRelay(page, relayUrl);
    await page.route('**/olmoe.prints', (r: any) => r.fulfill({ status: 200, body: Buffer.concat(leaves) }));
    await page.route('**/v1/holders**', async (r: any) => { if (r.request().url().endsWith(`?wallet=${holder.publicKey.toBase58()}`)) announced++; await second?.meet(); await r.fulfill({ status: 200, headers: open, contentType: 'application/json', body: JSON.stringify(second ? { ...second.who(), ageMs: 0 } : null) }); });
    // The key the tab makes, read the way the floor reads it: by its signature, and from the seats on this chain.
    await page.route('**/v1/key', async (r: any) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...open, 'access-control-allow-headers': 'authorization' } });
      const header = await r.request().headerValue('authorization').catch(() => null);
      await second?.meet();
      let status = 200, json: object;
      try { json = { model: C.name, ...lane.view(lane.read(header)!) }; }
      catch (e) { if (!(e instanceof Refused)) throw e; status = e.status; json = refusal(e); }
      await r.fulfill({ status, headers: open, json }).catch(() => {}); // the page may be gone by now
    });
    await page.route('https://huggingface.co/**', async (r: any) => {
      const range = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range ?? '');
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: open });
      if (r.request().url().endsWith('.json')) return r.fulfill({ status: 200, headers: open, contentType: 'application/json', body: files.index });
      pieces++;
      await new Promise((go) => setTimeout(go, 300));
      const a = Number(range?.[1] ?? 0), b = Math.min(Number(range?.[2] ?? files.file.length - 1), files.file.length - 1);
      await r.fulfill({ status: 206, headers: { ...open, 'content-range': `bytes ${a}-${b}/${files.file.length}` }, body: files.file.subarray(a, b + 1) });
    });
  };
  let second: Awaited<ReturnType<typeof openSecond>> | null = null;
  const lane = new SeatLane({ of: total, tokensADay: TOKENS_A_DAY, held: (machine) => second?.behind(machine) ?? null });
  await dress(page);
  // What keeps a screen on, counted. Like an iPhone, it says no until the page has been tapped once.
  await page.addInitScript(`{
    let held = 0, tapped = false, last = -1e9;
    addEventListener('click', (e) => { if (e.isTrusted) last = performance.now(); }, true);
    const request = async () => {
      tapped ||= performance.now() - last < 1000;
      if (!tapped) throw new DOMException('Permission was denied', 'NotAllowedError');
      let gone = false; held++;
      return { addEventListener() {}, release: async () => { if (!gone) { gone = true; held--; } } };
    };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    Object.defineProperty(window, 'screenHeld', { get: () => held });
  }`);
  const lit = (want: boolean) => page.waitForFunction((w: boolean) => (window as any).screenHeld === (w ? 1 : 0), want, { timeout: 3000 });
  await standIn(page, conn, holder, 'Test wallet', () => { if (refuse) { refuse = false; throw new Error('User rejected the request.'); } });
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.locator('#claim').screenshot({ path: join(shots, `${name}.png`) }); };
  const figure = (i: number) => page.locator('#claim dl dd').nth(i).textContent() as Promise<string>;
  const purse = async () => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, holder.publicKey)).catch(() => null))?.value.amount ?? 0);

  await page.goto(`${SITE}/seat/#claim`);
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await page.getByText(/^Costs /).waitFor();
  assert.equal(await page.locator('#claim-count').getAttribute('max'), PHONE ? '32' : '64', 'the most seats of this model a tab takes');
  if (process.env.PICTURE) {
    // The box a holder fills in, for a post: PICTURE=64 npx tsx devtools/tab-demo.ts <dir>
    await page.addStyleTag({ content: 'header { position: static !important; }' });
    await page.locator('#claim-count').fill(process.env.PICTURE);
    await page.getByRole('button', { name: `Claim ${process.env.PICTURE} seats` }).waitFor();
    await page.getByText(/^Costs /).waitFor();
    await page.waitForTimeout(900);
    await page.locator('#claim .panel').last().screenshot({ path: join(shots, 'guide-claim.png') });
    await browser.close(); stop(); process.exit(0);
  }
  if (process.env.KEY) {
    await page.addStyleTag({ content: 'header { position: static !important; }' });
    await page.locator('#claim-count').fill(`${KEY_OF}`);
    await page.getByRole('button', { name: `Claim ${KEY_OF} seats` }).waitFor();
    await page.getByText(/^Costs /).waitFor();
    await page.locator('#claim-count').evaluate((e: Element) => e.closest('div')!.parentElement!.setAttribute('id', 'pick'));
    await page.locator('#pick').screenshot({ path: join(shots, 'key-pick.png') });
    refuse = false;
    await page.getByRole('button', { name: `Claim ${KEY_OF} seats` }).click();
    await page.getByText(`Your ${KEY_OF} seats are open in this tab`).waitFor({ timeout: 90_000 });
    const session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n);
    await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
    second = await openSecond({ c: C, source, reader: new Near(conn, relayUrl), model: MODEL, tab, session: session.secretKey, share: 1, pricePerMCalls: HOUSE_PRICE, dailyMicro: 5n * U, onTrouble: () => {} });
    await page.getByText('tokens used today').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    await page.setViewportSize({ width: 800, height: 900 }); // larger letters for the picture
    const box = page.getByRole('heading', { name: 'Your key' }).locator('..');
    await box.screenshot({ path: join(shots, 'key-box.png') });
    console.log(await box.innerText());
    // What the holder asks on the live page carries the same key, and the page says what it did.
    const heard: string[] = [];
    const says = [['queue', { position: 0 }], ['start', { seats: KEY_OF, promptTokens: 9, reused: 0, seed: '1', temperature: 0, topP: 0.9, maxNew: 8, proof: null, tab: 'x', machines: [] }], ['prefill', { tokens: 9, ms: 5, heat: Array(total).fill(0) }],
      ...['Your', ' seats', ' go', ' first', '.'].map((text, i) => ['token', { i: i + 1, id: i, text, ms: 80, pass: [0, 1], e: Array(16).fill([0, 1, 2, 3, 4, 5, 6, 7]), m: Array(16).fill(Array(8).fill(0)), c: [], a: [i, i] }]),
      ['done', { tokens: 5, stopped: true, fingerprint: 'f'.repeat(64), ms: 500, firstMs: 90, promptTokens: 9, reused: 0, tokPerSec: 10, floorMs: 1, waitMs: 1, threads: 1, checked: 5, identical: 5, machines: [], proof: null }]].map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
    const talks = (to: any) => to.route('**/v1/chat', async (r: any) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...open, 'access-control-allow-headers': 'authorization, content-type' } });
      const by = (await r.request().headerValue('authorization')) ?? '', pass = lane.read(by), out = pass && lane.count(pass, { event: () => {}, end: () => {} });
      heard.push(pass?.who ?? 'nobody'); out?.event('start', { promptTokens: 240 }); out?.end();
      await r.fulfill({ status: 200, headers: open, contentType: 'text/event-stream', body: says });
    });
    const asks = async (from: any, whose: string) => {
      await from.getByLabel('Your message').fill('Who goes first?');
      await from.waitForFunction(() => (document.querySelector('textarea[aria-label="Your message"]') as HTMLTextAreaElement)?.placeholder.startsWith('Ask, or paste'), undefined, { timeout: 30_000 });
      await from.getByLabel('Your message').press('Enter');
      const line = from.getByText(`first in line, ${whose} ${KEY_OF === 1 ? 'seat' : `${KEY_OF} seats`}`);
      await line.waitFor({ timeout: 15_000 });
      return line;
    };
    // A friend's link: copied here, opened in a browser that has no wallet and no seats.
    await browser.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE });
    await box.getByRole('button', { name: 'Copy a link for a friend' }).click();
    await box.getByRole('button', { name: /^Link copied/ }).waitFor();
    const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(link.pathname, '/live/friend/');
    const other = await engine.launch(), wide = await other.newPage({ viewport: { width: 1440, height: 900 } }), small = await other.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    for (const [name, friend] of [['friend-desk', wide], ['friend-phone', small]] as const) {
      await dress(friend); await talks(friend);
      await friend.goto(`${SITE}/live/${link.hash}`); // on the site itself /live/friend/ sends them on to this
      await friend.getByRole('heading', { name: `You’re here on a friend’s ${KEY_OF} seats` }).waitFor({ timeout: 30_000 });
      assert.equal(new URL(friend.url()).hash, '', 'the address no longer holds the pass');
      await friend.waitForTimeout(2500);
      await friend.screenshot({ path: join(shots, `${name}.png`) });
      await asks(friend, 'on a friend’s');
      await friend.getByText(/^\d+ of 2,000 used today$/).filter({ hasNotText: /^0 / }).waitFor({ timeout: 10_000 });
    }
    await small.reload();
    await small.getByRole('heading', { name: /friend’s/ }).waitFor();
    await small.getByRole('button', { name: 'Ask without them' }).click();
    await small.reload(); await small.waitForTimeout(1500);
    assert.equal(await small.getByRole('heading', { name: /friend’s/ }).count(), 0, 'and it can be put away');
    await other.close();
    assert.equal(new Set(heard).size, 1); assert.match(heard[0], new RegExp(`^${holder.publicKey.toBase58()}/\\d+$`));
    await talks(page);
    await page.getByText('One friend used 480 of it today.').waitFor({ timeout: 30_000 });
    await box.screenshot({ path: join(shots, 'key-lent.png') });
    await box.getByRole('link', { name: 'the live page' }).click();
    const line = await asks(page, 'for your');
    assert.equal(heard.at(-1), holder.publicKey.toBase58(), 'the question went out with the key of these seats');
    await line.locator('..').locator('..').screenshot({ path: join(shots, 'key-live.png') });
    console.log('a friend asked on the holder\'s seats, and the holder went first on the live page');
    assert.deepEqual(errors, []);
    await browser.close(); stop(); process.exit(0);
  }
  await page.locator('#claim-count').fill('2');
  await page.getByRole('button', { name: 'Claim 2 seats' }).waitFor();
  await page.getByText(/^Costs /).waitFor();
  await shot('demo-1-ready');
  // A subject from the atlas: the two seats picked are the ones the model called most for it.
  // On a phone the settings are folded under the claim.
  const unfold = async () => { if (PHONE) await page.getByText('More choices').click(); };
  await unfold();
  await page.locator('#claim-like').selectOption('medicine');
  await page.getByText(/^Seats [\d, ]+, all called most for medicine, backed by/).waitFor();
  const chosen = (await page.getByText(/^Seats [\d, ]+, all called most for medicine/).textContent())!.match(/\d+/g)!.slice(0, 2).map(Number);
  assert.ok(chosen.includes(418), `the keenest seat is among ${chosen}`);
  assert.ok(new URL(page.url()).searchParams.get('subject') === 'medicine', 'the address follows the choice');
  await page.getByText(/^Costs /).waitFor();
  await shot('demo-1-medicine');
  await page.locator('#claim-like').selectOption('');
  await page.getByText(/^Costs /).waitFor();
  await page.getByRole('button', { name: 'Claim 2 seats' }).click();
  await page.getByText('You declined it, so nothing was sent.').waitFor();
  await page.waitForTimeout(1200);
  assert.ok(await page.getByText('You declined it, so nothing was sent.').isVisible(), 'the reason stays');
  await page.getByRole('button', { name: 'Claim 2 seats' }).click();
  await page.getByText('Reading your 2 seats').waitFor({ timeout: 20_000 }).catch(async (e: Error) => { await shot('demo-stuck'); console.log(errors.slice(0, 5)); throw e; });
  await lit(true);
  await shot('demo-2-reading');
  const t0 = Date.now();
  await page.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });
  console.log(`read, checked and open after ${((Date.now() - t0) / 1000).toFixed(1)} s, in ${pieces} pieces`);
  assert.equal(relay.seats.size, 1);
  // Once the seats are read, a phone keeps its screen on by itself and a computer only when asked to.
  await lit(PHONE);
  const keep = page.getByRole('button', { name: PHONE ? 'Screen stays on' : 'Keep the screen on' });
  await keep.click();
  await lit(!PHONE);
  await page.getByRole('button', { name: PHONE ? 'Keep the screen on' : 'Screen stays on' }).click();
  await lit(PHONE);
  await shot('demo-2-open');

  // The house: its own tab, its own price, and a conversation it has already answered.
  const session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n), trouble: string[] = [];
  await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
  second = await openSecond({ c: C, source, reader: new Near(conn, relayUrl), model: MODEL, tab, session: session.secretKey, share: 1, pricePerMCalls: HOUSE_PRICE, dailyMicro: 5n * U, onTrouble: (l) => trouble.push(l) });
  const talk = async (words: number, seed: number) => {
    for (let w = 0; w < words; w++) {
      const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, i) => Math.sin((i + 1) * (w + seed)))], C.hidden), jobs = mine.map((seat) => ({ seat, tok: 0 }));
      second!.look.note(x, jobs, own.answer(x, jobs));
    }
    await second!.look.done();
  };
  assert.deepEqual([second.view().holders, second.view().seats], [1, 2]);
  await talk(100, 1);
  const v = second.view();
  assert.deepEqual([v.asked, v.same, v.caught, trouble], [200, 200, 0, []]);
  await page.waitForTimeout(1500);
  assert.equal(await figure(0), '200');
  assert.equal(await figure(1), '$0.02', 'the page counts what the house signed for, not the price on chain');
  await shot('demo-3-earned');
  // The same two seats are this holder's own share of the model, by a key the tab made without asking the wallet.
  await page.getByText('Your 2 seats are a share of the model').waitFor({ timeout: 25_000 });
  await page.getByText('0 of 1,687 tokens used today').waitFor();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).copied = t; } } }));
  await page.getByRole('button', { name: 'Copy the API key' }).click();
  const pass = lane.read(`Bearer ${await page.evaluate(() => (window as any).copied)}`)!;
  assert.deepEqual([pass.wallet, pass.seats, pass.share, lane.ahead(pass)], [holder.publicKey.toBase58(), 2, 1687, true]);
  await page.getByRole('button', { name: /^Collect \$/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('#claim dl dd')[2].textContent !== '$0', null, { timeout: 20_000 });
  assert.equal(await purse(), 20_000n);
  console.log(`the house asked about ${v.asked} calls again, all the same, and the wallet got $${Number(await purse()) / 1e6}`);
  await page.getByRole('heading', { name: `Your ${PHONE ? 'phone' : 'computer'} got paid` }).waitFor({ timeout: 5000 });
  await page.waitForTimeout(800);
  await page.locator(`section[aria-label="Your ${PHONE ? 'phone' : 'computer'} got paid"]`).screenshot({ path: join(shots, 'demo-3-paid.png') });

  // A reload finds the seats in the browser: nothing is read again.
  const before = pieces;
  await page.reload();
  await page.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });
  assert.equal(pieces, before);
  // Nobody has touched this page yet, so the phone says what it needs and one tap anywhere is enough.
  await lit(false);
  if (PHONE) { await page.getByText('Tap anywhere to keep the screen on.').click(); await lit(true); await page.getByText('The screen stays on by itself.').waitFor(); }
  await second.meet();
  await talk(100, 2);
  assert.equal(second.view().asked, 400);

  // Opened anywhere else on the site, with no list of holders on the page, the tab still tells the floor that it is there.
  announced = 0;
  await page.goto(`${SITE}/docs/`);
  await until('the tab to tell the floor it is there', () => announced > 0, 20);
  await page.goto(`${SITE}/seat/#claim`);
  await page.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });

  // Going over to the practice model pays out what is waiting first.
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await unfold();
  await page.getByText('Practice model', { exact: true }).click();
  await page.getByText('This browser answers for one model at a time').waitFor();
  await page.locator('#claim-count').fill('8');
  await page.getByRole('button', { name: 'Claim 8 seats' }).waitFor();
  await page.getByText(/^Costs /).waitFor();
  await shot('demo-4-other');
  await page.getByRole('button', { name: 'Claim 8 seats' }).click();
  await page.getByText('Your 8 seats are open in this tab').waitFor({ timeout: 20_000 });
  assert.equal(await purse(), 40_000n, 'the last calls were paid before it left');

  // A computer with no wallet, and a phone that has one: the phone signs for the key on the computer's screen, and the
  // wallet's seats move from the first browser to that one.
  const people = (o: object) => engine.launchPersistentContext(mkdtempSync(join(tmpdir(), 'quorum-profile-')), { deviceScaleFactor: 2, reducedMotion: 'reduce', ...o });
  const desk = await people({ viewport: { width: 1440, height: 900 } }), hand = await people({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), screen = await desk.newPage(), phone = await hand.newPage();
  await dress(screen);
  await dress(phone);
  await standIn(phone, conn, holder, 'Test wallet', () => {});
  await screen.goto(`${SITE}/seat/#claim`);
  await screen.getByText('Point your phone’s camera at this.').waitFor();
  await screen.waitForTimeout(400);
  await screen.locator('#claim').screenshot({ path: join(shots, 'demo-5-code.png') });
  const link = await readCode(screen);
  assert.match(link, /\/seat\/\?node=[1-9A-HJ-NP-Za-km-z]{32,44}&tab=1#claim$/);
  await phone.goto(link);
  await phone.getByRole('button', { name: 'Test wallet' }).click();
  await phone.getByRole('button', { name: 'Claim 2 seats' }).waitFor();
  await phone.getByText(/^Costs /).waitFor();
  assert.equal(await phone.locator('#claim-count').getAttribute('max'), '64', 'the other tab has the same limit');
  await phone.locator('#claim').screenshot({ path: join(shots, 'demo-6-phone.png') });
  await phone.getByRole('button', { name: 'Claim 2 seats' }).click();
  await phone.getByText('2 seats are yours.').waitFor({ timeout: 20_000 });
  const signed = Date.now();
  await phone.locator('#claim').screenshot({ path: join(shots, 'demo-7-signed.png') });
  await screen.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 40_000 });
  console.log(`the computer was answering ${((Date.now() - signed) / 1000).toFixed(1)} s after the phone said the seats were its own`);
  await screen.waitForTimeout(400);
  await screen.locator('#claim').screenshot({ path: join(shots, 'demo-8-desk.png') });
  await second.meet();
  await talk(100, 3);
  assert.equal(second.view().asked, 600, 'and it is asked like any other');
  await screen.waitForTimeout(1500);
  assert.equal(await screen.locator('#claim dl dd').nth(0).textContent(), '200');

  // Stopping there is not undone by the seats still being the wallet's.
  await screen.getByRole('button', { name: 'Stop here' }).click();
  await screen.getByRole('button', { name: /^Start again for / }).waitFor({ timeout: 20_000 });
  await screen.waitForTimeout(6000);
  assert.equal(await screen.getByText('Your 2 seats are open in this tab').count(), 0);
  await screen.getByRole('button', { name: /^Start again for / }).click();
  await screen.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });
  assert.deepEqual(errors, []);
  second.close();
  await desk.close();
  await hand.close();
  console.log(`pictures in ${shots}`);
  await browser.close();
  await relay.close();
  stop();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
