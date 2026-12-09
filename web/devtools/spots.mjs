// Element screenshots of the parts that changed, at desktop and phone sizes, after their reveal has played.
// Usage: PLAYWRIGHT_FROM=<dir with playwright>/ node devtools/spots.mjs <outDir> [baseUrl]
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { chromium } = require('playwright');
const [, , out = '.local/spots', base = 'http://127.0.0.1:3940'] = process.argv;
const shots = [
  ['/', 'hero', 'section'],
  ['/', 'road', '#road'],
  ['/', 'numbers', '#numbers'],
  ['/docs/', 'docs-head', 'header'],
  ['/docs/', 'fig', 'figure.panel', true],
  ['/live/', 'live', 'main'],
];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const sz of [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  const p = await b.newPage({ viewport: { width: sz.width, height: sz.height }, deviceScaleFactor: 1, isMobile: sz.name === 'phone', hasTouch: sz.name === 'phone' });
  let at = '';
  for (const [path, name, sel, all] of shots) {
    if (path !== at) { await p.goto(base + path, { waitUntil: 'networkidle', timeout: 90000 }); await p.addStyleTag({ content: 'html{scroll-behavior:auto!important}' }); await p.evaluate(() => document.fonts.ready); at = path; }
    const els = await p.locator(sel).all();
    for (const [i, el] of (all ? els : els.slice(0, 1)).entries()) {
      if (!(await el.count())) continue;
      await el.scrollIntoViewIfNeeded();
      await p.waitForTimeout(2600);
      await el.screenshot({ path: `${out}/${sz.name}-${name}${all ? i + 1 : ''}.png`, timeout: 20000 }).catch((e) => console.log('skip', name, e.message.slice(0, 80)));
    }
  }
  await p.close();
}
await b.close();
console.log('ok');
