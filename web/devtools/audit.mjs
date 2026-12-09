// Scrolls every page screen by screen at desktop and phone sizes, saving each screen and listing anything wider than the viewport.
// Usage: PLAYWRIGHT_FROM=<dir with playwright>/ node devtools/audit.mjs <outDir> [baseUrl] [paths,comma]
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { chromium } = require('playwright');
const [, , out = '.local/audit', base = 'http://127.0.0.1:3940', list = '/,/live/,/docs/,/atlas/'] = process.argv;
const sizes = [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const sz of sizes) {
  for (const path of list.split(',')) {
    const p = await b.newPage({ viewport: { width: sz.width, height: sz.height }, deviceScaleFactor: 1, isMobile: sz.name === 'phone', hasTouch: sz.name === 'phone' });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    await p.goto(base + path, { waitUntil: 'networkidle', timeout: 90000 });
    await p.addStyleTag({ content: 'html{scroll-behavior:auto!important}' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(1200);
    const tag = `${sz.name}${path.replace(/\//g, '_')}`;
    const H = await p.evaluate(() => document.documentElement.scrollHeight);
    let i = 0;
    for (let y = 0; y < H && i < 40; y += sz.height * 0.9, i++) {
      await p.evaluate((v) => window.scrollTo(0, v), y);
      await p.waitForTimeout(900);
      await p.screenshot({ path: `${out}/${tag}${String(i).padStart(2, '0')}.png` });
    }
    const wide = await p.evaluate(() => {
      const W = innerWidth; const res = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > W + 1 || r.left < -1)) {
          let anc = el.parentElement, clipped = false;
          while (anc) { const cs = getComputedStyle(anc); if (/(hidden|auto|scroll|clip)/.test(cs.overflowX)) { clipped = true; break; } anc = anc.parentElement; }
          if (!clipped) res.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${Math.round(r.left)}..${Math.round(r.right)}`);
        }
      }
      return { overflow: document.documentElement.scrollWidth - W, wide: res.slice(0, 12) };
    });
    console.log(tag, 'screens', i, JSON.stringify(wide), errors.slice(0, 4));
    await p.close();
  }
}
await b.close();
