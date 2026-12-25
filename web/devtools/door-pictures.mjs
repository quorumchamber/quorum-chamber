// The pictures a personal link shows when it is pasted somewhere: one for each percent of /predictable/ and one for each seat of /which/.
// Shot from a local build, so nothing goes to the live site: node devtools/door-pictures.mjs <http://127.0.0.1:3962> <out dir> [percent|seat] [from] [to]
// devtools/doors.mjs writes the small pages that carry them. Needs cwebp: 1,125 pictures at 20 KB each instead of 70.
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { promisify } from 'node:util';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? `${homedir()}/git/still/devtools/`)('playwright');
const [,, site, out, kind = 'both', from = '0', to = '1023'] = process.argv;
const run = promisify(execFile), b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const CSS = `
  #og { position: fixed; inset: 0; z-index: 900; background: #05080e; overflow: hidden; }
  #og .wordmark { position: absolute; left: 48px; top: 28px; font-size: 27px; }
  #og h1 { position: absolute; left: 46px; margin: 0; white-space: nowrap; }
  #og p { position: absolute; left: 50px; bottom: 44px; margin: 0; font-size: 34px; letter-spacing: -0.02em; color: #a7b1c0; white-space: nowrap; }
  #og canvas, #og img { position: absolute; }
  #og .big { font-size: 236px !important; line-height: 0.9 !important; top: 128px; letter-spacing: -0.055em !important; }
  #og .big span { display: block; font-size: 108px; line-height: 1; letter-spacing: -0.045em; }
`;
async function room(path) {
  const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await p.route((u) => u.origin !== site, (r) => r.abort());
  await p.goto(site + path, { waitUntil: 'load' });
  await p.addStyleTag({ content: CSS });
  await p.evaluate(() => document.fonts.ready);
  return p;
}
const save = async (p, name) => {
  const png = `${out}/${name}.png`;
  await p.screenshot({ path: png });
  await run('cwebp', ['-quiet', '-m', '6', '-q', '52', png, '-o', `${out}/${name}.webp`]);
  rmSync(png);
};

/** A page of a hundred words, as bars. The share the model saw coming is in color, the rest is what got past it. */
async function percents() {
  mkdirSync(`${out}/predictable`, { recursive: true });
  const p = await room('/predictable/');
  await p.evaluate(() => {
    const og = document.createElement('div'); og.id = 'og';
    og.append(document.querySelector('.wordmark').cloneNode(true));
    og.insertAdjacentHTML('beforeend', '<h1 class="display big"><b style="font-weight:inherit"></b><span>predictable.</span></h1><p>Can you surprise an AI?</p><canvas width="1200" height="1260" style="left:640px;top:0;width:600px;height:630px"></canvas>');
    document.body.append(og);
  });
  for (let v = 0; v <= 100; v++) {
    await p.evaluate((v) => {
      document.querySelector('#og h1 b').textContent = `${v}%`;
      const g = document.querySelector('#og canvas').getContext('2d'), stops = [[139, 92, 246], [77, 141, 255], [39, 189, 214], [58, 224, 143]];
      let s = 7;
      const next = () => ((s = (s * 48271) % 2147483647) / 2147483647), wide = Array.from({ length: 100 }, () => 46 + next() * 128);
      const order = Array.from({ length: 100 }, (_, i) => [next(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), seen = new Set(order.slice(0, v));
      g.clearRect(0, 0, 1200, 1260);
      let x = 0, y = 118;
      wide.forEach((w, i) => {
        if (x + w > 1060) { x = 0; y += 82; }
        const t = (i / 99) * 3, k = Math.min(2, Math.floor(t)), f = t - k, c = stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * f));
        g.fillStyle = seen.has(i) ? `rgb(${c})` : '#222b39';
        g.beginPath(); g.roundRect(x, y, w, 40, 12); g.fill();
        x += w + 24;
      });
      window.rows = y;
    }, v);
    await save(p, `predictable/${v}`);
  }
  console.log('percents', await p.evaluate(() => window.rows));
}

/** The ring of /which/ with a line to one seat, the way a friend's link opens it. */
async function seats() {
  mkdirSync(`${out}/which`, { recursive: true });
  const all = Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => Number(from) + i);
  await Promise.all(Array.from({ length: Math.min(6, all.length) }, async () => {
    const p = await b.newPage({ viewport: { width: 1500, height: 1300 }, deviceScaleFactor: 1 });
    await p.route((u) => u.origin !== site, (r) => r.abort());
    for (let id = all.shift(); id !== undefined; id = all.shift()) {
      await p.setViewportSize({ width: 1500, height: 1300 });
      await p.goto(`${site}/which/?friend=${id}`, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts.ready);
      await p.locator('[class*="Which-module"][class*="number"] small').waitFor();
      await p.addStyleTag({ content: `${CSS} [class*="Which-module"][class*="number"] small { display: none !important; }` });
      await p.waitForTimeout(250);
      const src = `data:image/png;base64,${(await p.locator('[class*="Which-module"][class*="ring"]').first().screenshot()).toString('base64')}`;
      await p.setViewportSize({ width: 1200, height: 630 });
      await p.evaluate(async ([src, id]) => {
        const og = document.createElement('div'); og.id = 'og';
        og.append(document.querySelector('.wordmark').cloneNode(true));
        og.insertAdjacentHTML('beforeend', `<h1 class="display big">${id.toLocaleString('en-US')}<span>That’s me.</span></h1><p>Which one are you?</p><img style="left:592px;top:22px;width:586px">`);
        document.body.append(og);
        const i = og.querySelector('img'); i.src = src; await i.decode();
      }, [src, id]);
      await save(p, `which/${id}`);
    }
  }));
}
if (kind !== 'seat') await percents();
if (kind !== 'percent') await seats();
await b.close();
