// Presses "Make this seat" on the site and checks what comes out: a GLM-5.2 expert read, packed and matched in the page.
//
//   npx tsx devtools/real.ts [seat] [shots dir]     against a site on 3941, with made-up files in GLM-5.2's shape (nothing is downloaded)
//   BAD=print | BAD=files | BAD=chain     the same with a number on Solana that the seat doesn't add up to, with files that can't be read, or with a Solana that doesn't answer
//   LIVE=1 SITE=https://quorumchamber.com npx tsx devtools/real.ts 7231 shots     the real model (GitHub machines, .github/workflows/seat-tab.yml)
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const live = process.env.LIVE === '1', bad = process.env.BAD, SITE = process.env.SITE ?? 'http://localhost:3941', seat = Number(process.argv[2] ?? 7231), shots = process.argv[3] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(process.env.PLAYWRIGHT ?? `${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];

async function main() {
  if (live) await import('./github-only.ts');
  const browser = await engine.launch(), errors: string[] = [], phone = process.env.PHONE === '1';
  const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e: Error) => errors.push(e.message));
  let root = '', close = async () => {};
  if (!live) {
    const { published } = await import('../test/published.ts'), { GLM_EXPERT, packExpert } = await import('../src/glm/q4.ts'), { leafHash } = await import('../src/model/merkle.ts');
    const { Checkpoint, GLM_REPO } = await import('../src/glm/checkpoint.ts'), { expertWeights } = await import('../src/glm/trial.ts');
    const model = await published([seat], { ...GLM_EXPERT }), w = await expertWeights(new Checkpoint(model.base, 1), seat), leaf = leafHash(seat, packExpert(w.g, w.u, w.d));
    close = model.close;
    // Workers fetch too, so the whole browser context is routed.
    await page.context().route('https://huggingface.co/**', async (r: any) => {
      if (bad === 'files') return r.abort();
      const got = await r.fetch({ url: r.request().url().replace(GLM_REPO, model.base) });
      await r.fulfill({ response: got, headers: { ...got.headers(), 'access-control-allow-origin': '*' } });
    });
    const prints = Buffer.alloc(614_400); leaf.copy(prints, seat * 32);
    await page.context().route('**/glm-5.2.prints', (r: any) => r.fulfill({ body: prints }));
    // Solana, with the number these made-up files add up to.
    const { merkleRoot } = await import('../src/model/merkle.ts'), { ACCOUNT, pda, programId } = await import('../src/chain/program.ts'), account = Buffer.alloc(2_600);
    root = merkleRoot(Array.from({ length: 19_200 }, (_, i) => prints.subarray(i * 32, i * 32 + 32))).toString('hex');
    account.set(ACCOUNT.Model, 0); account.writeUInt16LE(1, 8); account.write('GLM-5.2', 10); account.write(bad === 'print' ? '47'.repeat(32) : root, 42, 'hex'); account.writeUInt16LE(78, 74); account.writeUInt16LE(3, 76); account.writeUInt16LE(256, 78);
    await page.context().route('https://solana-rpc.publicnode.com/**', async (r: any) => {
      const { method, params } = r.request().postDataJSON();
      if (bad === 'chain' || method !== 'getAccountInfo' || params[0] !== pda.model(1).toBase58()) return r.abort();
      await r.fulfill({ json: { jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: { owner: programId().toBase58(), lamports: 1, data: [account.toString('base64'), 'base64'], executable: false } } }, headers: { 'access-control-allow-origin': '*' } });
    });
  }
  await page.goto(`${SITE}/seat/`);
  await page.locator('#real-seat').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  const shot = async (name: string) => { await page.waitForTimeout(300); await page.locator('#real').screenshot({ path: join(shots, `${name}.png`) }); };
  await shot('1-before');
  await page.locator('#real-seat').fill(String(seat));
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Make this seat' }).click();
  await page.waitForTimeout(700);
  await shot('2-reading');
  if (bad && bad !== 'chain') {
    await page.locator('#real [role=alert]').waitFor({ timeout: 40_000 });
    await shot(`bad-${bad}`);
    assert.equal(await page.getByRole('button', { name: 'Save its portrait' }).count(), 0);
    if (bad === 'print') assert.match(await page.locator('#real ol li').nth(2).textContent(), /differs/);
    console.log(await page.locator('#real [role=alert]').textContent());
    assert.ok(await page.getByRole('button', { name: 'Try again' }).isEnabled());
    return browser.close().then(close);
  }
  await page.getByRole('button', { name: 'Save its portrait' }).waitFor({ timeout: live ? 240_000 : 40_000 });
  const took = Date.now() - t0, steps = await page.locator('#real ol li').allTextContents();
  await page.waitForTimeout(1300);
  await shot('3-made');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save its portrait' }).click()]);
  await file.saveAs(join(shots, 'portrait.png'));
  console.log(steps.join('\n'));
  console.log(`from the click to the end: ${(took / 1000).toFixed(1)} s · pictures in ${shots}`);
  assert.match(steps[2], /matches/);
  if (root) assert.ok(steps[2].includes(root.slice(0, 8)), `it goes up to ${root.slice(0, 8)}`);
  assert.match(steps[2], bad === 'chain' ? /^Check its fingerprint/ : /^Check it on Solana/);
  assert.equal(await page.locator('#real').getByText('Fifteen hashes took your seat').count(), bad === 'chain' ? 0 : 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
  assert.deepEqual(errors, []);
  await browser.close();
  await close();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
