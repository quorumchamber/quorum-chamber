// Screenshots of the built site at desktop and phone sizes, including the scroll-driven chamber at each step.
// Usage: PLAYWRIGHT_FROM=<dir with playwright installed>/ node devtools/shots.mjs <outDir> [baseUrl]
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { chromium } = require('playwright');

const [, , out = '.local/shots', base = 'http://127.0.0.1:3940'] = process.argv;
const sizes = [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const sz of sizes) {
  const p = await b.newPage({ viewport: { width: sz.width, height: sz.height }, deviceScaleFactor: 1 });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(base + '/', { waitUntil: 'networkidle' });
  await p.addStyleTag({ content: 'html{scroll-behavior:auto!important}' });
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: `${out}/${sz.name}-hero.png` });
  const split = await p.evaluate(() => { const el = document.getElementById('split'); const r = el.getBoundingClientRect(); return { top: r.top + scrollY, h: el.offsetHeight }; });
  for (const f of [0.05, 0.25, 0.5, 0.58, 0.72, 0.92]) {
    await p.evaluate((y) => window.scrollTo(0, y), split.top + (split.h - sz.height) * f);
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/${sz.name}-split-${Math.round(f * 100)}.png` });
  }
  for (const id of ['holders', 'live', 'record', 'numbers', 'seat']) {
    await p.evaluate((i) => document.getElementById(i).scrollIntoView(), id);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${out}/${sz.name}-${id}.png`, fullPage: false });
  }
  await p.evaluate(() => document.getElementById('live').scrollIntoView());
  await p.click('#live button.btn-primary');
  await p.waitForFunction(() => !document.querySelector('#live button.btn-primary').disabled, null, { timeout: 60000 });
  await p.waitForTimeout(200);
  await p.screenshot({ path: `${out}/${sz.name}-live-done.png`, fullPage: false });
  const liveBottom = await p.evaluate(() => { const el = document.querySelector('#live table'); el.scrollIntoView({ block: 'center' }); return document.querySelector('#live [role=status]')?.textContent; });
  await p.waitForTimeout(200);
  await p.screenshot({ path: `${out}/${sz.name}-live-table.png`, fullPage: false });
  await p.evaluate(() => document.querySelector('#record button.btn-primary').scrollIntoView({ block: 'center' }));
  await p.click('#record button.btn-primary');
  await p.waitForTimeout(400);
  const verdict = await p.evaluate(() => document.querySelector('#record [role=status]')?.textContent);
  await p.screenshot({ path: `${out}/${sz.name}-tally.png`, fullPage: false });
  await p.evaluate(() => [...document.querySelectorAll('h2')].find((h) => h.textContent.startsWith('The chamber opens')).closest('section').scrollIntoView());
  await p.waitForTimeout(3500);
  await p.screenshot({ path: `${out}/${sz.name}-close.png` });
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/${sz.name}-end.png` });
  for (const path of ['/atlas/', '/docs/']) {
    await p.goto(base + path, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    if (path === '/atlas/') {
      const c = await p.locator('canvas').boundingBox();
      await p.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.5);
      await p.waitForTimeout(200);
    }
    await p.screenshot({ path: `${out}/${sz.name}${path.replace(/\//g, '-')}top.png` });
  }
  console.log(sz.name, { overflow, live: liveBottom, verdict, errors });
  await p.close();
}
await b.close();
