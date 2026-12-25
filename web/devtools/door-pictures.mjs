// The pictures a personal link shows when it is pasted somewhere: one for each percent of /predictable/, one for each seat of /which/, one for each seat of /sit/, one for each expert of /600/ and one for each time of /fast/.
// Shot from a local build, so nothing goes to the live site: node devtools/door-pictures.mjs <http://127.0.0.1:3962> <out dir> [percent|seat|sit|600|fast] [from] [to]
// devtools/doors.mjs writes the small pages that carry them. Needs cwebp: 2,940 pictures at 10 to 20 KB each instead of 70.
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { promisify } from 'node:util';
import { onDial } from './doors.mjs';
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
const save = async (p, name, how = ['-m', '6', '-q', '52']) => {
  const png = `${out}/${name}.png`;
  await p.screenshot({ path: png });
  await run('cwebp', ['-quiet', ...how, png, '-o', `${out}/${name}.webp`]);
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
/** Every seat as a dot, sixteen rows of sixty-four, and the one they sat in. */
async function sat() {
  mkdirSync(`${out}/sit`, { recursive: true });
  const p = await room('/sit/');
  await p.evaluate(() => {
    const og = document.createElement('div'); og.id = 'og';
    og.append(document.querySelector('.wordmark').cloneNode(true));
    og.insertAdjacentHTML('beforeend', '<h1 class="display" style="top:84px;font-size:132px;line-height:1;letter-spacing:-0.055em">I sat inside an AI.</h1><p>Sit next to me.</p><canvas width="1200" height="630" style="left:0;top:0"></canvas>');
    document.body.append(og);
  });
  for (let id = Number(from); id <= Number(to); id++) {
    await p.evaluate((id) => {
      const g = document.querySelector('#og canvas').getContext('2d'), face = getComputedStyle(document.querySelector('#og h1')).fontFamily, stops = [[139, 92, 246], [77, 141, 255], [39, 189, 214], [58, 224, 143]];
      const hue = (e) => { const t = (e / 63) * 3, k = Math.min(2, Math.floor(t)), f = t - k; return stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * f)); };
      const X = (e) => 58 + e * 17, Y = (l) => 266 + l * 17, me = [X(id % 64), Y(Math.floor(id / 64))];
      g.clearRect(0, 0, 1200, 630);
      // The number stands beside its dot, on the side with room, and the dots behind it make way.
      const text = id.toLocaleString('en-US'); g.font = `500 74px ${face}`;
      const wide = g.measureText(text).width, right = me[0] + 40 + wide < 1130, x = right ? me[0] + 34 : me[0] - 34 - wide, y = Math.min(Math.max(me[1], Y(0) + 28), Y(15) - 28);
      // Sixteen shades and whole pixels, so the file stays small.
      for (let l = 0; l < 16; l++) for (let e = 0; e < 64; e++) {
        const [a, b] = [X(e), Y(l)];
        if ((a > x - 12 && a < x + wide + 12 && Math.abs(b - y) < 38) || Math.hypot(a - me[0], b - me[1]) < 28) continue;
        g.fillStyle = `rgb(${hue(Math.round(Math.floor(e / 4) * 4.2)).map((v, k) => Math.round([5, 8, 14][k] + (v - [5, 8, 14][k]) * 0.6))})`;
        g.beginPath(); g.arc(a, b, 4.6, 0, 7); g.fill();
      }
      g.fillStyle = '#fff'; g.beginPath(); g.arc(me[0], me[1], 12, 0, 7); g.fill();
      g.strokeStyle = `rgb(${hue(id % 64)})`; g.lineWidth = 4; g.beginPath(); g.arc(me[0], me[1], 19, 0, 7); g.stroke();
      g.textBaseline = 'middle'; g.fillStyle = '#edf1f7'; g.fillText(text, x, y + 4);
    }, id);
    await save(p, `sit/${id}`, ['-lossless', '-z', '9']);
  }
}
/** The 600 as cells, a column for each layer, and the one they ran. */
async function six() {
  mkdirSync(`${out}/600`, { recursive: true });
  const p = await room('/600/?test'), experts = JSON.parse(readFileSync(new URL('../src/data/six.json', import.meta.url), 'utf8'));
  await p.evaluate(() => {
    const og = document.createElement('div'); og.id = 'og';
    og.append(document.querySelector('.wordmark').cloneNode(true));
    og.insertAdjacentHTML('beforeend', '<h1 class="display" style="top:92px;font-size:104px;line-height:1;letter-spacing:-0.045em">I ran a piece of GLM-5.2.</h1><p></p><canvas width="1200" height="630" style="left:0;top:0"></canvas>');
    document.body.append(og);
  });
  for (let at = Number(from); at <= Math.min(Number(to), 599); at++) {
    await p.evaluate(([at, expert]) => {
      const g = document.querySelector('#og canvas').getContext('2d'), face = getComputedStyle(document.querySelector('#og h1')).fontFamily, stops = [[139, 92, 246], [77, 141, 255], [39, 189, 214], [58, 224, 143]];
      const l = Math.floor(at / 8), k = at % 8, hue = (l) => { const t = (Math.round(l / 5) / 14.8) * 3, k = Math.min(2, Math.floor(t)), f = t - k; return stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * f)); };
      const X = (l) => 50 + Math.round(l * 14.7), Y = (k) => 250 + k * 32;
      document.querySelector('#og p').textContent = `Expert ${expert} of layer ${3 + l}. Take the next one.`;
      g.clearRect(0, 0, 1200, 630);
      // The number stands beside its cell, on the side with room, and the cells behind it make way.
      const text = String(expert); g.font = `500 84px ${face}`;
      const wide = g.measureText(text).width, right = X(l) + 48 + wide < 1140, x = right ? X(l) + 38 : X(l) - 26 - wide, y = Math.min(Math.max(Y(k) + 14, Y(0) + 32), Y(7) - 4);
      for (let c = 0; c < 75; c++) for (let r = 0; r < 8; r++) {
        const [a, b] = [X(c), Y(r)];
        if ((a > x - 22 && a < x + wide + 12 && Math.abs(b + 14 - y) < 47) || (Math.abs(c - l) < 2 && Math.abs(r - k) < 2)) continue;
        g.fillStyle = `rgb(${hue(c).map((v, j) => Math.round([5, 8, 14][j] + (v - [5, 8, 14][j]) * 0.55))})`;
        g.beginPath(); g.roundRect(a, b, 11, 28, 3); g.fill();
      }
      g.fillStyle = '#fff'; g.beginPath(); g.roundRect(X(l) - 3, Y(k) - 3, 17, 34, 4); g.fill();
      g.strokeStyle = `rgb(${hue(l)})`; g.lineWidth = 4; g.beginPath(); g.roundRect(X(l) - 10, Y(k) - 10, 31, 48, 9); g.stroke();
      g.textBaseline = 'middle'; g.fillStyle = '#edf1f7'; g.fillText(text, x, y + 4);
    }, [at, experts[at]]);
    await save(p, `600/${at}`, ['-lossless', '-z', '9']);
  }
}
/** A time, and under it a square for each of the 600 calls it was for. */
async function fast() {
  mkdirSync(`${out}/fast`, { recursive: true });
  const p = await room('/fast/?test');
  await p.evaluate(() => {
    const og = document.createElement('div'); og.id = 'og';
    og.append(document.querySelector('.wordmark').cloneNode(true));
    og.insertAdjacentHTML('beforeend', '<h1 class="display" style="top:96px;font-size:250px;line-height:1;letter-spacing:-0.055em"><b style="font-weight:inherit"></b><span style="font-size:84px;letter-spacing:-0.035em;margin-left:26px">seconds</span></h1><p>for the experts of one GLM-5.2 word. How fast is yours?</p><canvas width="1200" height="630" style="left:0;top:0"></canvas>');
    document.body.append(og);
    const g = og.querySelector('canvas').getContext('2d'), stops = [[139, 92, 246], [77, 141, 255], [39, 189, 214], [58, 224, 143]];
    for (let i = 0; i < 600; i++) {
      const x = Math.floor(i / 8), t = (Math.round(x / 5) / 14.8) * 3, k = Math.min(2, Math.floor(t)), f = t - k;
      g.fillStyle = `rgb(${stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * f))})`;
      g.beginPath(); g.roundRect(50 + Math.round(x * 14.7), 376 + (i % 8) * 18, 11, 14, 2); g.fill();
    }
  });
  for (let n = Number(from); n <= Math.min(Number(to), 190); n++) {
    await p.evaluate((said) => { const h = document.querySelector('#og h1'); h.querySelector('b').textContent = said; h.style.fontSize = said.length > 4 ? '178px' : '250px'; h.style.top = said.length > 4 ? '142px' : '96px'; }, onDial(n));
    await save(p, `fast/${n}`, ['-lossless', '-z', '9']);
  }
}
if (kind === 'both' || kind === 'percent') await percents();
if (kind === 'both' || kind === 'seat') await seats();
if (kind === 'both' || kind === 'sit') await sat();
if (kind === 'both' || kind === '600') await six();
if (kind === 'both' || kind === 'fast') await fast();
await b.close();
