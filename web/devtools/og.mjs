// Link previews, 1200×630 at 2×, each one shot from the page it stands for: og.jpg (home), og-seat, og-live, og-atlas, og-models, og-which, og-predictable, og-sit, og-room, og-table, og-repo, og-glm, og-onchain, og-friend, og-together, og-ling, og-agents, og-word, og-cent, og-shipped, og-poem, og-run, og-runnew.
// Usage: node devtools/og.mjs <site, e.g. https://quorumchamber.com or http://127.0.0.1:3940> <out dir> [repo home six fast race prompt table page seat live atlas models memory which predictable sit room friend together ling agents word again cent shipped poem cheat tale run runnew]
// `live` and `which` ask the real demo something and shoot what it lights up. PLAYWRIGHT_FROM=<dir>/ says where playwright lives.
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? `${homedir()}/git/still/devtools/`)('playwright');
const [,, site, out, ...only] = process.argv;
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

const CSS = `
  .nav { background: none !important; border: 0 !important; box-shadow: none !important; backdrop-filter: none !important; }
  .nav-links { display: none !important; }
  .nav .wordmark { font-size: 27px !important; }
  [class*="LivePill"][class*="more"] { display: none !important; } /* a count that would be old by tomorrow */
  #og { position: fixed; inset: 0; z-index: 900; background: #05080e; overflow: hidden; }
  #og h1 { position: absolute; left: 48px; top: 50%; transform: translateY(-46%); width: 560px; margin: 0; font-size: 76px !important; line-height: 1.04 !important; }
  #og .wordmark { position: absolute; left: 48px; top: 26px; font-size: 27px; }
  #og img { position: absolute; }
`;
async function open(path, w = 1200, h = 630, init) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  if (init) await p.addInitScript(init);
  await p.goto(site + path, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  return p;
}
const save = async (p, name) => { await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 }); await p.close(); console.log(name); };
/** The site paints one gradient across a whole `.lit` line, measured at load; measure again after moving things. */
const relight = (p) => p.evaluate(() => document.querySelectorAll('.lit').forEach((l) => {
  const words = [...l.querySelectorAll('.w > span')], box = words.map((w) => w.getBoundingClientRect());
  if (!words.length) return;
  const x0 = Math.min(...box.map((r) => r.left)), x1 = Math.max(...box.map((r) => r.right));
  words.forEach((w, i) => { w.style.setProperty('--lw', `${x1 - x0}px`); w.style.setProperty('--lx', `${box[i].left - x0}px`); });
}));
/** A clean card in the site's own type: the page's wordmark, a headline, and pictures taken from the page. */
const card = (p, lines, shots) => p.evaluate(([lines, shots]) => {
  const og = document.createElement('div'); og.id = 'og';
  og.append(document.querySelector('.wordmark').cloneNode(true));
  const h = document.createElement('h1'); h.className = 'display';
  lines.forEach((l, i) => {
    const line = document.createElement('span'); line.style.cssText = 'display:block;white-space:nowrap';
    if (i === lines.length - 1) line.className = 'lit';
    l.split(' ').forEach((t, k) => { const w = document.createElement('span'), t1 = document.createElement('span'); w.className = 'w'; t1.textContent = t; w.append(t1); line.append(k ? ' ' : '', w); });
    h.append(line);
  });
  og.append(h);
  for (const { src, css } of shots) { const i = new Image(); i.src = src; i.style.cssText = css; og.append(i); }
  document.body.append(og);
  return Promise.all([...og.querySelectorAll('img')].map((i) => i.decode()));
}, [lines, shots]);

async function runs(path, asks, name) {
  const p = await open(`${path}#16gb`, 1440, 1300);
  await p.waitForTimeout(1500);
  const src = await p.locator('main canvas').evaluate((c) => c.toDataURL('image/png'));
  await p.setViewportSize({ width: 1200, height: 630 });
  await p.addStyleTag({ content: `${CSS} #og h1 { top: 92px; transform: none; width: auto; font-size: 84px !important; }` });
  await card(p, ['Can your computer', asks], [{ src, css: 'left:48px;top:296px;width:1104px' }]);
  await relight(p);
  await p.waitForTimeout(300);
  await save(p, name);
}

/** The rooms of /models/, with a margin on the right for the last caption, which is wider than its room. */
async function rooms(p) {
  const box = await p.locator('[role=group][aria-label$="for every expert"]').boundingBox();
  return `data:image/png;base64,${(await p.screenshot({ clip: { ...box, width: box.width + 34 }, fullPage: true })).toString('base64')}`;
}

const make = {
  /** An answer half written over its bars, by the live model. */
  async again() {
    const p = await open('/again/', 1240, 1000);
    await p.addStyleTag({ content: '.nav { display: none !important; } [data-doing] { font-size: 44px !important; }' });
    await p.getByRole('button', { name: 'Run it again' }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-doing] > [data-is="same"]').length >= 13, null, { timeout: 60000 });
    const box = await p.locator('[data-doing]').boundingBox();
    const src = `data:image/png;base64,${(await p.screenshot({ clip: { ...box, height: 184 }, animations: 'disabled' })).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 92px; transform: none; width: auto; font-size: 84px !important; }` });
    await card(p, ['Run an AI answer', 'a second time.'], [{ src, css: `left:48px;top:316px;width:${box.width}px` }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-again');
  },
  /** The 600 in the colors of their layers, the way the board looks once all of them are in, and dimmed because they aren't. */
  async six() {
    const p = await open('/600/', 1440, 1000);
    const src = await p.evaluate(() => {
      const c = document.createElement('canvas'), g = c.getContext('2d'), k = 2, pitch = 1104 / 75;
      c.width = 1104 * k; c.height = 8 * 25 * k;
      [...document.querySelectorAll('main section [style*="--hue"]')].slice(0, 600).forEach((e, i) => {
        const l = Math.floor(i / 8), own = i === 299;
        g.globalAlpha = own ? 1 : 0.42; g.fillStyle = own ? '#ffffff' : e.style.getPropertyValue('--hue');
        g.beginPath(); g.roundRect(l * pitch * k, (i % 8) * 25 * k, (pitch - 3) * k, 22 * k, 5); g.fill();
      });
      return c.toDataURL('image/png');
    });
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 104px; transform: none; width: auto; font-size: 92px !important; } #og p { position: absolute; left: 48px; top: 566px; margin: 0; font-size: 25px; letter-spacing: -0.015em; color: #7b8596; } #og p b { font-weight: 500; color: #3fe0a4; }` });
    await card(p, ['One word.', '600 experts.'], [{ src, css: 'left:48px;top:340px;width:1104px' }]);
    await p.evaluate(() => { const t = document.createElement('p'); t.innerHTML = 'A quorum is the minimum number of <b>members</b>'; document.getElementById('og').append(t); });
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-600');
  },
  /** The strip the page fills, in the colors of the layers. */
  async fast() {
    const p = await open('/fast/?test', 1440, 1000);
    const src = await p.evaluate(() => {
      const c = document.createElement('canvas'), g = c.getContext('2d'), k = 2, pitch = 1104 / 75, stops = [[139, 92, 246], [77, 141, 255], [39, 189, 214], [58, 224, 143]];
      c.width = 1104 * k; c.height = 8 * 22 * k;
      for (let i = 0; i < 600; i++) {
        const x = Math.floor(i / 8), t = (x / 74) * 3, s = Math.min(2, Math.floor(t)), f = t - s;
        g.fillStyle = `rgb(${stops[s].map((a, j) => Math.round(a + (stops[s + 1][j] - a) * f))})`;
        g.beginPath(); g.roundRect(x * pitch * k, (i % 8) * 22 * k, (pitch - 3) * k, 19 * k, 5); g.fill();
      }
      return c.toDataURL('image/png');
    });
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 110px; transform: none; width: auto; font-size: 108px !important; line-height: 1 !important; }` });
    await card(p, ['Your chip', 'against GLM-5.2.'], [{ src, css: 'left:48px;top:392px;width:1104px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-fast');
  },
  /** Two clocks: the recording, and the middle one of six runs on December 26 (4.2 to 5.9 s). */
  async race() {
    const p = await open('/race/?test', 1200, 630);
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 96px; transform: none; width: auto; font-size: 96px !important; line-height: 1 !important; }
      #og .two { position: absolute; left: 48px; right: 48px; top: 350px; display: grid; grid-template-columns: 1fr 1fr; gap: 48px; }
      #og .two div { border-top: 2px solid rgba(206,224,255,.18); padding-top: 14px; } #og .two div + div { border-image: var(--spectrum) 1; }
      #og .two p { margin: 0; font-size: 24px; letter-spacing: -0.015em; color: #a7b1c0; } #og .two b { display: block; margin-top: 18px; font-size: 176px; line-height: .8; font-weight: 500; letter-spacing: -0.055em; color: #7b8596; } #og .two div + div b { color: #edf1f7; } #og .two b i { font-style: normal; font-size: 64px; letter-spacing: -0.03em; margin-left: 10px; }` });
    await card(p, ['Race', 'the old us.'], []);
    await p.evaluate(() => { const d = document.createElement('div'); d.className = 'two'; d.innerHTML = '<div><p>December 25, recorded</p><b>22.5<i>s</i></b></div><div><p>December 26, live</p><b>4.8<i>s</i></b></div>'; document.getElementById('og').append(d); });
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-race');
  },
  /** A bookmarks bar with the button on it, over the top of the page's own article. */
  async page() {
    const p = await open('/page/?test', 1200, 630);
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 92px; transform: none; width: auto; font-size: 104px !important; line-height: 1 !important; }
      #og .bm { position: absolute; left: 0; right: 0; top: 356px; display: flex; align-items: center; gap: 44px; height: 92px; padding: 0 48px; background: #17202e; font-size: 25px; letter-spacing: -0.015em; color: #8a96a8; }
      #og .bm b { display: inline-flex; align-items: center; height: 60px; padding: 0 26px; border-radius: 11px; background: #fff; color: #05080e; font-size: 29px; font-weight: 500; letter-spacing: -0.025em; }
      #og .pg { position: absolute; left: 0; right: 0; top: 448px; bottom: 0; padding: 40px 48px 0; background: #f4f1ea; color: #14120f; font-size: 50px; line-height: 1.12; font-weight: 500; letter-spacing: -0.035em; }` });
    await card(p, ['Ask the page', 'you’re on.'], []);
    await p.evaluate(() => { const og = document.getElementById('og'), bar = document.createElement('div'), pg = document.createElement('div'); bar.className = 'bm'; bar.innerHTML = '<span>Mail</span><span>News</span><span>Recipes</span><b>Ask this page</b><span>Maps</span><span>To read</span>'; pg.className = 'pg'; pg.textContent = document.querySelector('article h3').textContent; og.append(bar, pg); });
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-page');
  },
  /** The board of the page, with what a pirate does to it. */
  async prompt() {
    const p = await open('/system-prompt/?test', 1200, 630);
    await p.getByRole('button', { name: 'a pirate' }).click();
    await p.waitForTimeout(500);
    const cells = await p.locator('[class*="cells"]').evaluate((el) => [...el.querySelectorAll('button')].map((b) => [...b.querySelectorAll('i')].map((x) => x.dataset.is)));
    const [plain, own] = await p.locator('[class*="score"] b').allTextContents();
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 96px; transform: none; width: auto; font-size: 80px !important; line-height: 1.02 !important; }
      #og .n { position: absolute; left: 48px; right: 48px; top: 292px; display: grid; grid-template-columns: 1fr 1fr; gap: 48px; } #og .n p { display: flex; align-items: baseline; gap: 18px; margin: 0; font-size: 24px; line-height: 1.3; letter-spacing: -0.015em; color: #a7b1c0; }
      #og .n b { font-size: 168px; line-height: .86; font-weight: 500; letter-spacing: -0.055em; color: #3fe0a4; } #og .n p + p b { color: #edf1f7; } #og .n span { max-width: 9em; }
      #og .c { position: absolute; left: 48px; right: 48px; top: 472px; display: grid; grid-template-columns: repeat(20, 1fr); gap: 10px 6px; } #og .c div { display: grid; gap: 3px; } #og .c i { display: block; height: 26px; border-radius: 5px; background: #2b384a; } #og .c .right { background: #3fe0a4; } #og .c .lost { background: #ff6b5e; }` });
    await card(p, ['Does your system prompt', 'make the AI dumber?'], []);
    await p.evaluate(({ cells, plain, own }) => {
      const n = document.createElement('div'), c = document.createElement('div');
      n.className = 'n'; n.innerHTML = `<p><b>${plain}</b><span>of 40 right with one plain line</span></p><p><b>${own}</b><span>right when it talks like a pirate</span></p>`;
      c.className = 'c'; c.innerHTML = cells.map((x) => `<div>${x.map((k) => `<i class="${k}"></i>`).join('')}</div>`).join('');
      document.getElementById('og').append(n, c);
    }, { cells, plain, own });
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-prompt');
  },
  /** The three invoices in four colors, and the table made of them, below the headline. */
  async table() {
    const p = await open('/table/?test', 1200, 900);
    await p.addStyleTag({ content: '[class*="_tries"], [class*="_go"], [class*="_foot"], [class*="_end"] { display: none !important; } [class*="_sheet"] { grid-template-columns: 5fr 6fr !important; margin: 0 !important; } [class*="_left"], [class*="_right"] { min-height: 0 !important; padding: 26px 30px !important; } [class*="_x"] { display: none !important; } [class*="_marks"], [class*="_paper"] textarea { font-size: 23px !important; line-height: 1.62 !important; } [class*="_table"] table { font-size: 21px !important; }' });
    const src = `data:image/png;base64,${(await p.locator('[class*="_sheet"]').screenshot({ animations: 'disabled' })).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 84px; transform: none; width: auto; font-size: 92px !important; line-height: 1 !important; }` });
    await card(p, ['Paste a mess.', 'Get a table.'], [{ src, css: 'left:48px;top:298px;width:1104px;border-radius:14px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-table');
  },
  /** The replies in their colors, and the four trays they went into, below the headline. */
  async sort() {
    const p = await open('/sort/?test', 1360, 1000);
    await p.addStyleTag({ content: '[class*="_tries"], [class*="_go"], [class*="_foot"], [class*="_move"] { display: none !important; } [class*="_desk"] { grid-template-columns: 5fr 9fr !important; margin: 0 !important; } [class*="_scroll"] { max-height: none !important; }' });
    const src = `data:image/png;base64,${(await p.locator('[class*="_desk"]').screenshot({ animations: 'disabled' })).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 78px; transform: none; width: auto; font-size: 84px !important; line-height: 1 !important; white-space: nowrap; }` });
    await card(p, ['Paste a list. It sorts itself.'], [{ src, css: 'left:48px;top:206px;width:1104px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-sort');
  },
  async typos() {
    const p = await open('/typos/?test', 1200, 1000);
    await p.addStyleTag({ content: '[class*="_side"], [class*="_tries"], [class*="_where"] { display: none !important; } [class*="_desk"] { grid-template-columns: 1fr !important; margin: 0 !important; width: 1104px; } [class*="_sheet"] { padding: 0 52px !important; border-radius: 20px 20px 0 0 !important; overflow: hidden; height: 400px; } [class*="_marks"], textarea { font-size: 31px !important; line-height: 2.08 !important; } [class*="_paper"] { margin-top: -112px; }' });
    await p.waitForTimeout(300);
    const src = `data:image/png;base64,${(await p.locator('[class*="_sheet"]').screenshot({ animations: 'disabled' })).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 74px; transform: none; width: auto; font-size: 82px !important; line-height: 1 !important; white-space: nowrap; }` });
    await card(p, ['Fix my typos. Don’t rewrite me.'], [{ src, css: 'left:48px;top:214px;width:1104px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-typos');
  },
  async home() {
    const p = await open('/');
    await p.addStyleTag({ content: CSS });
    await p.evaluate(() => {
      const h1 = document.querySelector('h1'), sec = h1.closest('section'), copy = h1.parentElement;
      sec.style.cssText += ';min-height:630px;height:630px';
      document.querySelector('[role=group][aria-label^="One token"]').style.visibility = 'hidden';
      for (const el of copy.children) if (el !== h1 && !el.querySelector('[class*="LivePill"]')) el.style.display = 'none';
      copy.style.paddingTop = '150px';
      h1.style.cssText += ';font-size:62px;line-height:1.04';
    });
    await relight(p);
    await p.waitForTimeout(6000);
    await save(p, 'og');
  },
  async seat() {
    const p = await open('/seat/');
    await p.addStyleTag({ content: CSS });
    await p.evaluate(() => {
      const h1 = document.querySelector('h1'), head = h1.closest('header');
      for (const el of h1.parentElement.children) if (el !== h1) el.style.display = 'none';
      document.querySelector('.nav').style.position = 'absolute';
      for (const el of document.querySelector('main').children) if (el !== head) el.style.display = 'none';
      const shade = document.createElement('i'); // the headline runs over the chip, so the chip goes dark under it
      shade.style.cssText = 'position:absolute;inset:0;background:linear-gradient(90deg,#05080e 6%,rgba(5,8,14,.8) 48%,rgba(5,8,14,.55) 72%,rgba(5,8,14,0) 92%)';
      head.firstElementChild.after(shade);
      head.style.cssText += ';position:fixed;inset:0;height:630px;min-height:630px;padding:0;margin:0';
      h1.style.cssText += ';font-size:84px;position:fixed;left:48px;top:226px;margin:0;max-width:none;width:max-content;white-space:nowrap';
    });
    await relight(p);
    await p.waitForTimeout(1800);
    await save(p, 'og-seat');
  },
  async live() {
    const p = await open('/live/', 1440, 1100);
    await p.fill('textarea', 'Why split one AI model over many computers?');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(2600);
    const map = p.locator('canvas[aria-label^="A grid of 16 layers"]');
    await map.scrollIntoViewIfNeeded();
    const box = await map.boundingBox(), src = await map.evaluate((c) => c.toDataURL('image/png')), w = 600;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: CSS });
    await card(p, ['Six computers.', 'One AI.', 'Ask it anything.'], [{ src, css: `left:580px;top:${(630 - (w * box.height) / box.width) / 2}px;width:${w}px` }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-live');
  },
  async atlas() {
    const p = await open('/atlas/', 1440, 1300);
    const map = p.locator('main canvas').first();
    await map.scrollIntoViewIfNeeded(); await p.waitForTimeout(2500);
    const src = await map.evaluate((c) => c.toDataURL('image/png'));
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: CSS });
    await card(p, ['One huge AI,', 'cut into', '19,200 seats.'], [{ src, css: 'left:540px;top:-75px;width:780px;filter:brightness(1.7)' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-atlas');
  },
  async models() {
    const p = await open('/models/', 1160, 1300);
    await p.addStyleTag({ content: '.nav { display: none !important; }' });
    await p.waitForTimeout(1200);
    const src = await rooms(p);
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: CSS });
    const many = JSON.parse(readFileSync(new URL('../src/data/open-models.json', import.meta.url), 'utf8')).models.length;
    await card(p, [`${many} big open`, 'models.', 'All made of', 'experts.'], [{ src, css: 'left:490px;top:66px;width:688px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-models');
  },
  /** One for each amount of memory: og-models-8 … og-models-512. */
  memory: () => Promise.all([8, 16, 24, 32, 48, 64, 96, 128, 256, 512].map(async (gb) => {
    // The rooms believe the screen has few pixels, and draw solid color where a card this small would only dim it with gaps.
    const p = await open(`/models/${gb}gb/`, 1160, 1300, () => Object.defineProperty(window, 'devicePixelRatio', { value: 1 }));
    await p.addStyleTag({ content: '.nav { display: none !important; } [class*="__shelf"] figcaption a { color: #fff !important; }' });
    await p.waitForTimeout(2500);
    const src = await rooms(p);
    const glm = (await p.locator('h1 .lit').innerText()).replace(/^All/, 'all').replace(' GLM', '\nGLM').split('\n');
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 88px !important; }` });
    await card(p, [`${gb} GB`, 'holds', ...glm], [{ src, css: 'left:490px;top:66px;width:688px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, `og-models-${gb}`);
  })),
  async shipped() {
    const p = await open('/shipped/', 1100, 1300);
    await p.addStyleTag({ content: '.nav { display: none !important; }' });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('[class*="board"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: CSS });
    const count = readFileSync(new URL('../src/lib/shipped.ts', import.meta.url), 'utf8').match(/^\s*\{ at: '/gm).length;
    await card(p, ['48 hours.', `${count} things`, 'you can open.'], [{ src, css: 'left:590px;top:96px;width:900px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-shipped');
  },
  async predictable() {
    const p = await open('/predictable/', 1500, 1300);
    await p.waitForTimeout(800);
    await p.addStyleTag({ content: '[class*="Predictable-module"][class*="sentence"] { width: 1240px; font-size: 71px !important; margin: 0 !important; }' });
    const src = 'data:image/png;base64,' + (await p.locator('[class*="Predictable-module"][class*="sentence"]').first().screenshot()).toString('base64');
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 98px !important; white-space: nowrap; top: 128px !important; bottom: auto !important; }` });
    await card(p, ['How predictable are you?'], [{ src, css: 'left:50px;top:322px;width:1100px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-predictable');
  },
  /** GLM-4.7-Flash's board after a real answer: which of its 2,944 seats the words called. */
  async glm() {
    const p = await open('/glm-4-7-flash/', 1440, 1200);
    await p.addStyleTag({ content: '.nav { display: none !important; }' });
    await p.locator('textarea').fill('In two sentences, why do big open models use experts?');
    await p.getByRole('button', { name: 'Ask', exact: true }).click();
    await p.waitForFunction(() => document.querySelector('[role=status]')?.textContent === 'Done', null, { timeout: 240000 });
    await p.waitForTimeout(400);
    const src = await p.locator('figure canvas').first().evaluate((c) => c.toDataURL('image/png'));
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 72px !important; width: 470px; }` });
    await card(p, ['Ask', 'GLM-4.7-Flash.', 'Watch its seats.'], [{ src, css: 'left:560px;top:176px;width:600px;border-radius:6px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-glm');
  },
  /** The model accounts as the page lists them: name, seats, weights root, address. */
  async onchain() {
    const p = await open('/onchain/', 1440, 1300);
    await p.addStyleTag({ content: '.nav { display: none !important; }' });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('section:has(#the-models) ul').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 72px !important; width: 470px; }` });
    await card(p, ['Every address', 'we use.', 'Open each one.'], [{ src, css: 'left:560px;top:208px;width:600px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-onchain');
  },
  /** The square of everything GLM-5.2 can read at once, with DOOM in it. */
  async repo() {
    const p = await open('/repo/?test', 1500, 1000);
    await p.waitForTimeout(1500);
    const src = await p.locator('main canvas').first().evaluate((c) => c.toDataURL('image/png'));
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 72px !important; }` });
    await card(p, ['Can GLM-5.2', 'read your', 'whole repo?'], [{ src, css: 'left:606px;top:43px;width:544px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-repo');
  },
  async together() {
    const p = await open('/together/#64.Kim~16.Lee~32.Ada~128.Max~8.Jo', 1500, 1300);
    await p.waitForTimeout(1600);
    const src = 'data:image/png;base64,' + (await p.locator('[class*="wheel"]').first().screenshot()).toString('base64');
    await p.setViewportSize({ width: 1200, height: 630 });
    await card(p, ['How much AI', 'is in your', 'group chat?'], [{ src, css: 'left:592px;top:32px;width:566px' }]);
    await relight(p);
    await save(p, 'og-together');
  },
  async ling() {
    const p = await open('/run-ling-3-3-flash/#64.Kim~32.Lee~32.Ada~96.Max~16.Jo', 1500, 1300);
    await p.waitForTimeout(1600);
    const src = 'data:image/png;base64,' + (await p.locator('[class*="wheel"]').first().screenshot()).toString('base64');
    await p.setViewportSize({ width: 1200, height: 630 });
    await card(p, ['Could your', 'group chat hold', 'Ling-3.3-flash?'], [{ src, css: 'left:612px;top:42px;width:546px' }]);
    await relight(p);
    await save(p, 'og-ling');
  },
  async which() {
    const p = await open('/which/', 1500, 1300);
    await p.fill('main input', 'I bake bread at five in the morning');
    await p.keyboard.press('Enter');
    await p.getByRole('heading', { name: /^You.re seat/ }).waitFor({ timeout: 60_000 });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('[class*="Which-module"][class*="ring"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 96px !important; }` });
    await card(p, ['Which seat', 'are you?'], [{ src, css: 'left:580px;top:22px;width:586px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-which');
  },
  /** The book as the demo reads it at that moment, the words that called one seat in color. Asks nobody to sit down. */
  async sit() {
    const p = await open('/sit/', 1440, 1000);
    await p.getByRole('button', { name: /^Take seat / }).waitFor({ timeout: 60_000 });
    await p.addStyleTag({ content: '[class*="Sit-module"][class*="called"] { color: var(--hue) !important; text-decoration: none !important; animation: none !important; } [class*="Sit-module"][class*="__text"] { -webkit-mask-image: none !important; mask-image: none !important; width: 560px; height: 420px !important; } [class*="Sit-module"][class*="__text"] p { font-size: 44px !important; line-height: 1.28 !important; color: #5d6779 !important; } [class*="Sit-module"][class*="__book"] { background: none !important; border: 0 !important; }' });
    await p.waitForFunction(() => document.querySelectorAll('[class*="Sit-module"][class*="called"]').length > 14 && document.querySelector('[class*="Sit-module"][class*="__text"] p:last-child').textContent.length > 150, null, { timeout: 120_000 });
    const src = `data:image/png;base64,${(await p.locator('[class*="Sit-module"][class*="__text"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 92px !important; }` });
    await card(p, ['Sit inside', 'an AI.'], [{ src, css: 'left:596px;top:105px;width:560px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-sit');
  },
  /** The answer the page shows, every word in the color of whose seat it called. */
  async room() {
    const p = await open('/room/?still', 1440, 1000), text = p.locator('figure [class*="SharedRoom-module"][class*="answer"]');
    await text.waitFor({ timeout: 60_000 });
    await p.addStyleTag({ content: 'html, body, main, figure { background: transparent !important; } figure { border-color: transparent !important; } figure [class*="SharedRoom-module"][class*="answer"] { width: 572px; font-size: 37px !important; line-height: 1.32 !important; }' });
    const src = `data:image/png;base64,${(await text.screenshot({ omitBackground: true })).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 80px !important; }` });
    await card(p, ['Put your', 'group chat', 'inside an AI.'], [{ src, css: 'left:592px;top:112px;width:572px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-room');
  },
  async word() {
    const p = await open('/word/', 1440, 1300);
    await p.getByText('The same number.').waitFor({ timeout: 60_000 });
    await p.addStyleTag({ content: '[class*="WordTrace-module"][class*="fold"] { width: 760px !important; height: 600px !important; }' });
    await p.getByRole('button', { name: 'gravity', exact: true }).click();
    await p.waitForTimeout(2200);
    const src = await p.locator('main canvas').evaluate((c) => c.toDataURL('image/png'));
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 76px !important; }` });
    await card(p, ['Follow a word', 'down to', 'Solana.'], [{ src, css: 'left:500px;top:14px;width:760px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-word');
  },
  /** Needs a floor that sells answers, so it's shot from a local site with `centRoom` (node/devtools/cent-room.ts) behind it. */
  async cent() {
    const p = await open('/cent/', 1500, 1300);
    await p.getByRole('button', { name: /night/ }).click();
    await p.getByText('It opens for a cent').waitFor({ timeout: 60_000 });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('[class*="Cent-module"][class*="ring"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 92px !important; }` });
    await card(p, ['Pay a cent.', 'See who', 'earned it.'], [{ src, css: 'left:580px;top:22px;width:586px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-cent');
  },
  async agents() {
    const p = await open('/which/', 1500, 1300);
    await p.fill('main input', 'I write Rust for a living and I have two cats.');
    await p.keyboard.press('Enter');
    await p.getByRole('heading', { name: /^You.re seat/ }).waitFor({ timeout: 60_000 });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('[class*="Which-module"][class*="ring"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 88px !important; }` });
    await card(p, ['Ask your AI', 'which seat', 'you are.'], [{ src, css: 'left:580px;top:22px;width:586px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-agents');
  },
  /** The preview of a link a holder gives a friend: the seat map with the holder's seats in color and one of them kept free. */
  async friend() {
    const p = await open('/seat/', 1440, 1000);
    await p.locator('#claim svg[viewBox="0 0 600 306"]').waitFor({ timeout: 60_000 });
    const src = await p.locator('#claim svg[viewBox="0 0 600 306"]').evaluate((svg) => {
      const dots = [...svg.querySelectorAll('circle')], hue = (t) => `hsl(${265 - t * 110} 85% ${64 - t * 8}%)`;
      dots.forEach((c, i) => {
        const ring = Math.floor(i / 64), at = i % 64, held = ring >= 7 && ring < 11 && at >= 38 && at < 54, kept = i === 8 * 64 + 45;
        c.style.fill = kept ? '#fff' : held ? hue((at - 38) / 15) : 'rgba(206,224,255,.24)';
        c.setAttribute('r', kept ? '7' : held ? '4' : '2.6');
        if (kept) svg.append(c);
      });
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); svg.setAttribute('width', '1200'); svg.setAttribute('height', '612');
      return `data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}`;
    });
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { font-size: 88px !important; }` });
    await card(p, ['A friend', 'saved you', 'a seat.'], [{ src, css: 'left:500px;top:150px;width:680px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-friend');
  },
  run: () => runs('/run-glm-5-2/', 'run GLM-5.2?', 'og-run'),
  runnew: () => runs('/run-glm-5-4/', 'run GLM-5.4?', 'og-runnew'),
  async cheat() {
    const p = await open('/cheat/?test', 1440, 1000), grid = p.locator('main canvas'), off = async () => Number(/([\d,]+) of 6,144 numbers are off/.exec(await p.locator('figcaption').last().innerText())?.[1].replace(',', '') ?? 0);
    await p.locator('figcaption', { hasText: ' off' }).waitFor();
    // One weight changed, till it is one that most of the answer hangs on.
    for (let i = 0; i < 60 && await off() < 4000; i++) { await p.getByRole('radio', { name: 'Change one weight' }).click(); await p.waitForTimeout(250); }
    await p.getByRole('button', { name: 'Hand in both answers' }).click();
    await p.locator('[role=status] h2').waitFor();
    await p.waitForTimeout(300);
    const src = await grid.evaluateAll((all) => all.map((c) => c.toDataURL('image/png')));
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 96px; transform: none; width: auto; font-size: 100px !important; }` });
    await card(p, ['Try to cheat', 'a Solana program.'], src.map((s1, i) => ({ src: s1, css: `left:${48 + i * 564}px;top:374px;width:540px` })));
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-cheat');
  },
  async tale() {
    const p = await open('/tale/?test', 1440, 1100);
    await p.waitForFunction(() => document.querySelectorAll('[data-kind]').length > 40 && !document.querySelector('main button.btn-primary').disabled, null, { timeout: 60_000 });
    await p.waitForTimeout(300);
    const shot = async (sel) => `data:image/png;base64,${(await p.locator(sel).screenshot()).toString('base64')}`;
    const story = await shot('[aria-live=polite] p'), experts = await (async () => { await p.addStyleTag({ content: '[aria-label^="Experts"] > p { display: none !important; }' }); return shot('[role=img][aria-label^="Experts"]'); })();
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { top: 84px; transform: none; width: auto; font-size: 78px !important; }` });
    await card(p, ['A storyteller', 'in one Solana program.'], [{ src: story, css: 'left:48px;top:300px;width:700px' }, { src: experts, css: 'left:800px;top:304px;width:352px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-tale');
  },
  async poem() {
    const p = await open('/poem/', 660, 1300);
    await p.addStyleTag({ content: '.nav, main header { visibility: hidden !important; } [aria-label^="The poem"] { border: 0 !important; padding: 0 !important; font-size: 47px !important; } button[aria-pressed]::after { display: none !important; }' });
    await p.waitForTimeout(600);
    const src = `data:image/png;base64,${(await p.locator('[aria-label^="The poem"]').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og, #og .wordmark { visibility: visible !important; }` });
    const said = JSON.parse(readFileSync(new URL('../src/data/poem.json', import.meta.url), 'utf8')).words.slice(1).filter((w) => w.word !== '\n');
    await card(p, ['GLM-5.2', 'read a poem.', 'It saw', `${said.filter((w) => w.seats.rank === 1).length} of ${said.length}`, 'coming.'], [{ src, css: 'left:612px;top:120px;width:560px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, 'og-poem');
  },
  /** One for each memory size on /poem: og-poem-8 … og-poem-128, the bars of that size beside how much of the next word it has ready. */
  poemmem: () => Promise.all([8, 16, 24, 32, 64, 128].map(async (gb) => {
    const p = await open(`/poem/${gb}gb/`, 1440, 1100);
    await p.addStyleTag({ content: '.nav { display: none !important; } #warm ol b { transition: none !important; }' });
    await p.locator('#warm ol').scrollIntoViewIfNeeded();
    await p.waitForFunction((want) => document.querySelector('#warm [aria-pressed="true"]')?.textContent === want, `${gb} GB`);
    await p.waitForTimeout(700);
    const ready = await p.locator('#warm [aria-live="polite"] b').innerText();
    const src = `data:image/png;base64,${(await p.locator('#warm ol').screenshot()).toString('base64')}`;
    await p.setViewportSize({ width: 1200, height: 630 });
    await p.addStyleTag({ content: `${CSS} #og h1 { width: 520px; font-size: 80px !important; }` });
    await card(p, [`${gb} GB has`, `${ready} of the`, 'next word', 'ready.'], [{ src, css: 'left:600px;top:84px;width:560px' }]);
    await relight(p);
    await p.waitForTimeout(300);
    await save(p, `og-poem-${gb}`);
  })),
};
await Promise.all((only.length ? only : Object.keys(make)).map((k) => make[k]()));
await b.close();
