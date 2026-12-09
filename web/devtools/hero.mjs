// Hero-only screenshots with WebGL: desktop and phone, after the planet has been running for a few seconds.
// Usage: PLAYWRIGHT_FROM=<dir>/ node devtools/hero.mjs <outDir> [baseUrl] [waitMs]
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { chromium } = require('playwright');
const [, , out = '.local/v2', base = 'http://127.0.0.1:3940', wait = '4500'] = process.argv;
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const sz of [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  const p = await b.newPage({ viewport: { width: sz.width, height: sz.height }, deviceScaleFactor: 2 });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  await p.goto(base + '/', { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(Number(wait));
  const ready = await p.evaluate(() => document.querySelector('.planet')?.dataset.ready ?? document.querySelector('.planet')?.dataset.failed ?? 'none');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.screenshot({ path: `${out}/${sz.name}-hero.png` });
  if (sz.name === 'phone') { await p.evaluate(() => window.scrollTo(0, innerHeight * 0.8)); await p.waitForTimeout(800); await p.screenshot({ path: `${out}/${sz.name}-hero2.png` }); }
  console.log(sz.name, { ready, overflow, errors });
  await p.close();
}
await b.close();
