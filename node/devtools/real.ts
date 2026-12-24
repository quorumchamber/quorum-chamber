// Presses "Make this seat" on the site and checks what comes out: a GLM-5.2 expert read, packed and matched in the page.
//
//   npx tsx devtools/real.ts [seat] [shots dir]     against a site on 3941, with made-up files in GLM-5.2's shape (nothing is downloaded)
//   BAD=print | BAD=files     the same with a fingerprint that isn't the published one, or with files that can't be read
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
  let want = '', close = async () => {};
  if (!live) {
    const { published } = await import('../test/published.ts'), { GLM_EXPERT, packExpert } = await import('../src/glm/q4.ts'), { leafHash } = await import('../src/model/merkle.ts');
    const { Checkpoint, GLM_REPO } = await import('../src/glm/checkpoint.ts'), { expertWeights } = await import('../src/glm/trial.ts');
    const model = await published([seat], { ...GLM_EXPERT }), w = await expertWeights(new Checkpoint(model.base, 1), seat), leaf = leafHash(seat, packExpert(w.g, w.u, w.d));
    want = leaf.toString('hex');
    close = model.close;
    // Workers fetch too, so the whole browser context is routed.
    await page.context().route('https://huggingface.co/**', async (r: any) => {
      if (bad === 'files') return r.abort();
      const got = await r.fetch({ url: r.request().url().replace(GLM_REPO, model.base) });
      await r.fulfill({ response: got, headers: { ...got.headers(), 'access-control-allow-origin': '*' } });
    });
    await page.context().route('**/glm-5.2.prints', async (r: any) => { const b = Buffer.alloc(614_400); if (bad !== 'print') leaf.copy(b, seat * 32); await r.fulfill({ body: b }); });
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
  if (bad) {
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
  if (want) assert.ok(steps[2].includes(want.slice(0, 8)), `the node packs it to ${want.slice(0, 8)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
  assert.deepEqual(errors, []);
  await browser.close();
  await close();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
