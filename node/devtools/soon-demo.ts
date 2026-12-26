// The live page (/live/) beginning an answer before Ask, in a browser, against the floor's own code with made-up weights: the
// words are letters at random, everything else is real. A proxy on 3979 slows the words to the pace of the live demo.
//
// It needs a built site: the dev server mounts every page twice, and the second time the front page's answer is gone.
//   (cd ../web && NEXT_DIST_DIR=.next-soon NEXT_PUBLIC_FLOOR_URL=http://localhost:3979 npx next build && python3 -I -m http.server 3977 -d .next-soon --bind 127.0.0.1)
//   npx tsx devtools/soon-demo.ts [shots dir]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { C, randomChamber } from '../test/random-moe.ts';

const SITE = process.env.SITE ?? 'http://localhost:3977', shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-shots-'));
mkdirSync(shots, { recursive: true });
const engine = createRequire(`${homedir()}/git/still/devtools/`)('playwright')[process.env.ENGINE ?? 'chromium'];
// Dice over made-up weights would end some answers before they begin, so here only the length ends them.
const ch = await randomChamber({ c: { ...C, eos: [] } }), at = new URL(ch.url), asks: { q: string; soon?: string }[] = [], went: string[] = [], heard: boolean[] = [], pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const proxy = createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (d) => parts.push(d)).on('end', () => {
    let body = Buffer.concat(parts);
    if (req.url === '/v1/chat' && req.method === 'POST') { const b = JSON.parse(body.toString()); asks.push({ q: b.messages.at(-1).content, soon: b.soon }); body = Buffer.from(JSON.stringify({ ...b, maxTokens: 40 })); }
    if (req.url === '/v1/go' && req.method === 'POST') went.push(JSON.parse(body.toString()).id);
    const up = request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers: { ...req.headers, host: at.host, 'content-length': body.length } }, async (r) => {
      if (req.url === '/v1/go' && req.method === 'POST') heard.push(r.statusCode === 200);
      res.writeHead(r.statusCode!, r.headers);
      let buf = '';
      try { for await (const d of r) {
        if (!/event-stream/.test(String(r.headers['content-type']))) { res.write(d); continue; }
        buf += d;
        for (let cut; (cut = buf.indexOf('\n\n')) >= 0; buf = buf.slice(cut + 2)) { const e = buf.slice(0, cut + 2); if (e.startsWith('event: prefill')) await pause(420); if (e.startsWith('event: token')) await pause(60); res.write(e); }
      } } catch { /* called off */ }
      res.end();
    });
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy());
    up.end(body);
  });
});
await new Promise<void>((ok) => proxy.listen(3979, '127.0.0.1', ok));

const errors: string[] = [], browser = await engine.launch();
try {
  for (const phone of [false, true]) {
    const as = phone ? 'phone' : 'desk', p = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone });
    p.on('pageerror', (e: Error) => errors.push(e.message));
    p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/404|status of 503/.test(m.text())) errors.push(m.text()); });
    asks.length = went.length = 0;
    await p.goto(`${SITE}/live/`);
    const box = p.getByLabel('Your message'), ask = p.getByRole('button', { name: 'Ask', exact: true }), words = p.locator('[data-turn] p').first();
    await p.getByText('It starts on your answer while you type.').waitFor({ timeout: 30_000 });
    // Typed in one go, a thought, then Ask.
    await box.pressSequentially('Why is the sea salty?', { delay: 30 });
    await p.getByText('Your answer has started').waitFor();
    await pause(900);
    await box.scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `soon-${as}-1-begun.png`) });
    assert.equal(asks.length, 1, 'begun once, at the end'); assert.ok(asks[0].soon);
    assert.equal(await p.locator('[data-turn]').count(), 0, 'and not shown');
    await ask.click();
    await pause(60);
    const there = (await words.innerText()).length;
    assert.ok(there >= 8, `${there} letters there at once`);
    await p.getByText(/tokens were ready when you asked/).waitFor({ timeout: 40_000 });
    await p.screenshot({ path: join(shots, `soon-${as}-2-answered.png`) });
    assert.deepEqual([asks.length, went.length, went[0]], [1, 1, asks[0].soon]);
    // A pause in the middle, and then more of the question.
    await box.pressSequentially('And is it', { delay: 20 }); await pause(700);
    await box.pressSequentially(' getting any saltier?', { delay: 20 }); await pause(900);
    assert.deepEqual(asks.slice(1).map((a) => a.q), ['And is it', 'And is it getting any saltier?']);
    await box.press('Enter');
    await p.getByText(/tokens were ready when you asked/).nth(1).waitFor({ timeout: 40_000 });
    assert.equal(asks.length, 3);
    // Asked at once, nothing is begun, and it's answered all the same.
    await box.fill('Is it safe to drink?'); await box.press('Enter');
    await p.locator('[data-turn]').nth(2).getByText('fingerprint').waitFor({ timeout: 40_000 });
    assert.equal(asks.at(-1)!.soon, undefined);
    // Cleared again: given up.
    await box.pressSequentially('Never mind that one?', { delay: 10 }); await p.getByText('Your answer has started').waitFor();
    await box.fill(''); await pause(400);
    assert.equal(ch.floor.active.length, 0); assert.equal(went.length, 2);
    // Under the pointer, or under a finger.
    const q = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: phone }); q.on('pageerror', (e: Error) => errors.push(e.message));
    await q.goto(`${SITE}/live/`); await q.getByText('It starts on your answer while you type.').waitFor();
    const chip = q.locator('button', { hasText: 'Quorum' }).or(q.locator('button[class*=chip]')).first(), n = asks.length;
    if (!phone) { await chip.hover(); await pause(800); await chip.click(); await q.getByText(/ready when you asked/).waitFor({ timeout: 40_000 }); assert.equal(asks.length, n + 1); }
    // A finger stays down for about a tenth of a second.
    else { await chip.dispatchEvent('pointerdown', { pointerType: 'touch' }); await pause(100); await chip.evaluate((e: any) => e.click()); await q.getByText('fingerprint').first().waitFor({ timeout: 40_000 }); assert.equal(asks.length, n + 1); assert.ok(asks.at(-1)!.soon); }
    await q.close();
    // On the front page: begun there, asked there, read on /live/.
    const f = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone }), m = asks.length, w = went.length; f.on('pageerror', (e: Error) => errors.push(e.message));
    await f.goto(`${SITE}/`); const bar = f.getByLabel('Your question to the live model'); await bar.scrollIntoViewIfNeeded(); await pause(400); await bar.click();
    await f.getByText('starts on your answer while you type').waitFor();
    await bar.pressSequentially('Why is the sea salty?', { delay: 30 }); await f.getByText('Your answer has started').waitFor(); await pause(700);
    await f.screenshot({ path: join(shots, `soon-${as}-3-front.png`) });
    await f.locator('form', { has: bar }).getByRole('button', { name: 'Ask' }).click(); const t = Date.now();
    await f.waitForURL('**/live/'); await f.waitForFunction(() => (document.querySelector('[data-turn] p') as HTMLElement)?.innerText.trim().length > 7, undefined, { timeout: 15_000 });
    const took = Date.now() - t;
    await f.getByText(/tokens were ready when you asked/).waitFor({ timeout: 40_000 });
    await f.screenshot({ path: join(shots, `soon-${as}-4-taken.png`) });
    assert.deepEqual([asks.length - m, went.length - w], [1, 1], 'asked once, begun once'); console.log(as, 'front page to words', took, 'ms');
    // The offered questions: one press. The mouse is then over whatever /live/ has at that place, and that may be another question.
    if (!phone) for (const i of [0, 1, 2]) {
      const g = await browser.newPage({ viewport: { width: 1440, height: 900 } }), had: number = asks.length; g.on('pageerror', (e: Error) => errors.push(e.message));
      await g.goto(`${SITE}/`); const pick = g.getByRole('group', { name: 'Questions to start with' }).getByRole('button').nth(i); await pick.waitFor(); await g.getByText('Reading A Christmas Carol').or(g.getByText('An open 7B model')).waitFor(); await pause(400);
      await pick.hover(); await g.getByText('Your answer has started').waitFor(); await pick.click(); await g.waitForURL('**/live/');
      await g.getByText(/tokens were ready when you asked/).waitFor({ timeout: 40_000 });
      assert.equal(asks.length - had, 1, `question ${i} is asked once`); await g.close();
    }
    await p.close(); await f.close();
    console.log(as, 'good', there);
  }
  assert.ok(heard.length >= 6 && heard.every(Boolean), `the floor heard every Ask: ${heard}`);
  assert.equal(ch.floor.status().asking.now, 0);
  if (errors.length) console.log(errors);
  assert.deepEqual(errors, []);
  console.log('all good', shots);
} finally { await browser.close(); proxy.close(); proxy.closeAllConnections(); await ch.close(); }
