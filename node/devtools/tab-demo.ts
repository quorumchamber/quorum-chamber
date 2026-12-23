// Seats of the live demo's model in a browser tab, end to end on a local validator (127.0.0.1 only): experts of the real size
// with made-up weights, a wallet that signs once, a page that reads and checks them, and the house that asks it again about
// answers it already has and pays its own price. Nothing is downloaded: Hugging Face's name answers from this process.
//
//   (cd ../web && npx next dev -p 3941)      then      npx tsx devtools/tab-demo.ts [shots dir]      (ENGINE=webkit for Safari's)
//
// Playwright is read from ~/git/still/devtools.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { ins, pda } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { LocalExperts, OLMOE as C, expertLeaf, seatCount } from '../src/real/moe.ts';
import { openSecond } from '../src/real/second.ts';
import type { TensorSource } from '../src/real/source.ts';
import { Relay, RELAY_URL } from '../src/relay/relay.ts';
import { localRelay, localRpc, standIn, testChain } from './testchain.ts';

const SITE = process.env.SITE ?? 'http://localhost:3941', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];
const U = 1_000_000n, MODEL = 3, CHAIN_PRICE = 1n, HOUSE_PRICE = 100n * U;

/** Experts of the real size whose weights are noise, the same for the same name. */
class Noise implements TensorSource {
  readonly label = 'noise';
  private readonly made = new Map<string, Uint8Array>();
  async info(name: string) {
    const shape = name.includes('down_proj') ? [C.hidden, C.inter] : [C.inter, C.hidden];
    return { dtype: 'BF16', shape, start: 0, end: shape[0] * shape[1] * 2, shard: 'mem' };
  }
  async read(name: string) {
    const had = this.made.get(name);
    if (had) return had.slice();
    let h = 2166136261;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const n = C.hidden * C.inter, f = new Float32Array(n), u = new Uint32Array(f.buffer), out = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0; f[i] = ((h / 4294967296) * 2 - 1) / 40; }
    for (let i = 0; i < n; i++) { out[2 * i] = (u[i] >>> 16) & 255; out[2 * i + 1] = u[i] >>> 24; }
    this.made.set(name, out);
    return out.slice();
  }
  async readJson<T>(): Promise<T> { throw new Error('no files here'); }
}

/** The three tensors of each of these seats as a published file: the index, the header and the bytes by range. */
async function published(source: Noise, seats: number[]) {
  const names = seats.flatMap((s) => ['gate_proj', 'up_proj', 'down_proj'].map((p) => `model.layers.${Math.floor(s / C.experts)}.mlp.experts.${s % C.experts}.${p}.weight`));
  const table: Record<string, unknown> = {}, parts: Uint8Array[] = [];
  let at = 0;
  for (const name of names) { const b = await source.read(name), i = await source.info(name); table[name] = { dtype: i.dtype, shape: i.shape, data_offsets: [at, at + b.length] }; at += b.length; parts.push(b); }
  const head = Buffer.from(JSON.stringify(table)), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(head.length));
  return { index: JSON.stringify({ weight_map: Object.fromEntries(names.map((n) => [n, 'a.safetensors'])) }), file: Buffer.concat([size, head, ...parts]) };
}

/** Reads the chain, and finds the relay here instead of where the claim says it is. */
class Near extends ChainReader {
  constructor(conn: ConstructorParameters<typeof ChainReader>[0], private readonly url: string) { super(conn, undefined, 0); }
  override async nodes(id: number) { return (await super.nodes(id)).map((n) => ({ ...n, node: { ...n.node, endpoint: n.node.endpoint.replace(RELAY_URL, this.url) } })); }
}

async function main() {
  const { conn, admin, holder: fund, pay, usdc, stop } = await testChain(CHAIN_PRICE), holder = await fund(1, 80_500n), house = await fund(1, 0n);
  await pay(house.publicKey, 5n);
  const total = seatCount(C), from = holder.publicKey.toBytes().slice(0, 4).reduce((n, b, i) => n + b * 256 ** i, 0) % total, mine = [from, (from + 1) % total].sort((a, b) => a - b);
  const source = new Noise(), arena = new Arena(), own = new LocalExperts(arena, C);
  await own.load(source, mine);
  const leaves = Array.from({ length: total }, (_, s) => (mine.includes(s) ? expertLeaf(arena, own.held.get(s)!) : Buffer.alloc(32, s % 251))), files = await published(source, mine);
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: MODEL, name: C.name, weightsRoot: merkleTree(leaves).root, layers: C.layers, denseLayers: 0, experts: C.experts, topK: C.topK, hidden: C.hidden, expertBytes: moeSeatBytes(C) })], [admin]);

  const relay = new Relay(), relayUrl = await relay.listen(), errors: string[] = [];
  // A profile on disk, as people have: Safari's private windows forget what a page kept as soon as it is left.
  const browser = await engine.launchPersistentContext(mkdtempSync(join(tmpdir(), 'quorum-profile-')), { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' }), page = await browser.newPage();
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
  await localRpc(page);
  await localRelay(page, relayUrl);
  let refuse = true;
  await standIn(page, conn, holder, 'Test wallet', () => { if (refuse) { refuse = false; throw new Error('User rejected the request.'); } });
  let pieces = 0;
  const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length' };
  await page.route('**/olmoe.prints', (r: any) => r.fulfill({ status: 200, body: Buffer.concat(leaves) }));
  await page.route('https://huggingface.co/**', async (r: any) => {
    const range = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range ?? '');
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: open });
    if (r.request().url().endsWith('.json')) return r.fulfill({ status: 200, headers: open, contentType: 'application/json', body: files.index });
    pieces++;
    await new Promise((go) => setTimeout(go, 300));
    const a = Number(range?.[1] ?? 0), b = Math.min(Number(range?.[2] ?? files.file.length - 1), files.file.length - 1);
    await r.fulfill({ status: 206, headers: { ...open, 'content-range': `bytes ${a}-${b}/${files.file.length}` }, body: files.file.subarray(a, b + 1) });
  });
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.locator('#claim').screenshot({ path: join(shots, `${name}.png`) }); };
  const figure = (i: number) => page.locator('#claim dl dd').nth(i).textContent() as Promise<string>;
  const purse = async () => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, holder.publicKey)).catch(() => null))?.value.amount ?? 0);

  await page.goto(`${SITE}/seat/#claim`);
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await page.getByText(/^Costs /).waitFor();
  assert.equal(await page.locator('#claim-count').getAttribute('max'), '64', 'a tab takes 64 seats of this model at most');
  await page.locator('#claim-count').fill('2');
  await page.getByRole('button', { name: 'Claim 2 seats' }).waitFor();
  await page.getByText(/^Costs /).waitFor();
  await shot('demo-1-ready');
  await page.getByRole('button', { name: 'Claim 2 seats' }).click();
  await page.getByText('You declined it, so nothing was sent.').waitFor();
  await page.waitForTimeout(1200);
  assert.ok(await page.getByText('You declined it, so nothing was sent.').isVisible(), 'the reason stays');
  await page.getByRole('button', { name: 'Claim 2 seats' }).click();
  await page.getByText('Reading your 2 seats').waitFor({ timeout: 20_000 }).catch(async (e: Error) => { await shot('demo-stuck'); console.log(errors.slice(0, 5)); throw e; });
  await shot('demo-2-reading');
  const t0 = Date.now();
  await page.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });
  console.log(`read, checked and open after ${((Date.now() - t0) / 1000).toFixed(1)} s, in ${pieces} pieces`);
  assert.equal(relay.seats.size, 1);

  // The house: its own tab, its own price, and a conversation it has already answered.
  const session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n), trouble: string[] = [];
  await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
  const second = await openSecond({ c: C, source, reader: new Near(conn, relayUrl), model: MODEL, tab, session: session.secretKey, share: 1, pricePerMCalls: HOUSE_PRICE, dailyMicro: 5n * U, onTrouble: (l) => trouble.push(l) });
  const talk = async (words: number, seed: number) => {
    for (let w = 0; w < words; w++) {
      const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, i) => Math.sin((i + 1) * (w + seed)))], C.hidden), jobs = mine.map((seat) => ({ seat, tok: 0 }));
      second.look.note(x, jobs, own.answer(x, jobs));
    }
    await second.look.done();
  };
  assert.deepEqual([second.view().holders, second.view().seats], [1, 2]);
  await talk(100, 1);
  const v = second.view();
  assert.deepEqual([v.asked, v.same, v.caught, trouble], [200, 200, 0, []]);
  await page.waitForTimeout(1500);
  assert.equal(await figure(0), '200');
  assert.equal(await figure(1), '$0.02', 'the page counts what the house signed for, not the price on chain');
  await shot('demo-3-earned');
  await page.getByRole('button', { name: /^Collect \$/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('#claim dl dd')[2].textContent !== '$0', null, { timeout: 20_000 });
  assert.equal(await purse(), 20_000n);
  console.log(`the house asked about ${v.asked} calls again, all the same, and the wallet got $${Number(await purse()) / 1e6}`);

  // A reload finds the seats in the browser: nothing is read again.
  const before = pieces;
  await page.reload();
  await page.getByText('Your 2 seats are open in this tab').waitFor({ timeout: 20_000 });
  assert.equal(pieces, before);
  await second.meet();
  await talk(100, 2);
  assert.equal(second.view().asked, 400);

  // Going over to the practice model pays out what is waiting first.
  await page.getByRole('button', { name: 'Test wallet' }).click();
  await page.getByText('Practice model').click();
  await page.getByText('This browser answers for one model at a time').waitFor();
  await page.locator('#claim-count').fill('8');
  await page.getByRole('button', { name: 'Claim 8 seats' }).waitFor();
  await page.getByText(/^Costs /).waitFor();
  await shot('demo-4-other');
  await page.getByRole('button', { name: 'Claim 8 seats' }).click();
  await page.getByText('Your 8 seats are open in this tab').waitFor({ timeout: 20_000 });
  assert.equal(await purse(), 40_000n, 'the last calls were paid before it left');
  assert.deepEqual(errors, []);
  second.close();
  console.log(`pictures in ${shots}`);
  await browser.close();
  await relay.close();
  stop();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
