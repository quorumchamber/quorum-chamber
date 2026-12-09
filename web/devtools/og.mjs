// Renders public/og.jpg from the built hero: wordmark, headline and the live planet, 1200×630 at 2×.
// Usage: PLAYWRIGHT_FROM=<dir with playwright installed>/ node devtools/og.mjs public/og.jpg (site served at 127.0.0.1:3940)
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:3940/', { waitUntil: 'networkidle' });
await p.evaluate(() => document.fonts.ready);
await p.evaluate(() => {
  const h1 = document.querySelector('h1');
  const sec = h1.closest('section');
  sec.style.minHeight = '630px'; sec.style.height = '630px';
  const strip = document.querySelector('[role=group][aria-label^="One token"]');
  strip.style.visibility = 'hidden';
  h1.nextElementSibling.style.display = 'none';
  const cta = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Talk to the live chamber').parentElement;
  cta.style.display = 'none';
  document.querySelectorAll('[class*="LivePill"][class*="more"]').forEach((m) => (m.style.display = 'none'));
  document.querySelectorAll('.nav-links').forEach((n) => (n.style.display = 'none'));
  h1.parentElement.style.paddingTop = '150px';
});
await p.waitForTimeout(6000);
await p.screenshot({ path: out, type: 'jpeg', quality: 88 });
await b.close();
