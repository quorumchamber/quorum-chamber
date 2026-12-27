// The site's list of pages for search engines, and the sums on its pages about running GLM-5.2 and GLM-5.4.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const web = new URL('../../web/src/', import.meta.url);
const { fits, MEMORY, roomIn, RUN, WHOLE_GB, WORD_GB } = await import(new URL('lib/fits.ts', web).href), { CALLED, meant, PAGES } = await import(new URL('lib/pages.ts', web).href) as typeof import('../../web/src/lib/pages.ts');

test('every page is on the list for search engines, and nothing else is', () => {
  const app = new URL('app/', web), listed = PAGES;
  const there = readdirSync(app, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_') && existsSync(new URL(`${d.name}/page.tsx`, app))).map((d) => `${d.name}/`);
  assert.deepEqual([...listed].sort(), ['', ...there].sort());
});

test('an address read off a picture and typed a little wrong still gets there', () => {
  const to = (t: string) => meant(t, PAGES, CALLED);
  for (const [typed, page] of Object.entries({
    '/run-glm-5.2': 'run-glm-5-2', '/run-glm5-2': 'run-glm-5-2', '/Run-GLM-5.2/': 'run-glm-5-2', '/glm-5.2': 'run-glm-5-2', '/run_glm_5_4': 'run-glm-5-4', '/run-ling-3.3-flash': 'run-ling-3-3-flash',
    '/Live': 'live', '/LIVE/': 'live', '/live.': 'live', '/live,': 'live', '/lvie': 'live', '/liv': 'live', '/typo': 'typos', '/poems': 'poem', '/seats': 'seat', '/sits': 'sit', '/model': 'models', '/words': 'word', '/togehter': 'together',
    '/systemprompt': 'system-prompt', '/system%20prompt': 'system-prompt', '/agent': 'agents', '/atlas.html': 'atlas', '/models/16': 'models', '/live/anything': 'live', '/demo': 'live',
  })) assert.equal(to(typed), `/${page}/`, typed);
  // Halfway between two pages, or near none of them: say so instead of guessing.
  for (const t of ['/', '', '//', '/s', '/set', '/zebra', '/wp-admin', '/.env', '/%E0%A4%A', '/a', '/600000']) assert.equal(to(t), null, t);
  for (const p of PAGES.filter(Boolean)) assert.equal(to(`/${p}`), `/${p}`);
  for (const [n, p] of Object.entries(CALLED)) { assert.ok(PAGES.includes(`${p}/`), p); assert.ok(!PAGES.includes(`${n}/`), n); assert.equal(to(`/${n}`), `/${p}/`); }
  // It is written into the page as text, so it has to work with nothing around it.
  const alone = new Function('typed', 'pages', 'called', `const __name = (f) => f; return (${meant.toString()})(typed, pages, called)`) as typeof meant; // __name is the test runner's own
  assert.equal(alone('/run-glm-5.2', PAGES, CALLED), '/run-glm-5-2/');
});

test('what a computer holds of GLM-5.2', () => {
  assert.equal(Math.round(WHOLE_GB), 404);
  assert.equal(Math.round(WORD_GB), 12);
  assert.deepEqual(fits(16), { alone: false, seats: 854, share: 854 / 19_200, computers: 24 }, 'as many laptops as our posts say');
  assert.deepEqual(fits(512), { alone: true, seats: 19_200, share: 1, computers: 1 });
  assert.deepEqual(Object.values<{ name: string; calls: number }>(RUN).map((m) => [m.name, m.calls]), [['GLM-5.2', 600], ['GLM-5.4', 824]]);
  for (const gb of MEMORY) {
    const f = fits(gb);
    assert.equal(f.alone, f.computers === 1);
    assert.ok(f.computers * roomIn(gb) >= WHOLE_GB && (f.computers - 1) * roomIn(gb) < WHOLE_GB, `${gb} GB`);
  }
  // Only a computer that also has room for the shared part holds it alone.
  assert.ok(!fits(370).alone && fits(370).seats === 19_200 && fits(370).computers === 2);
});

test('the loop on the GLM-5.4 page adds up: 78 layers held, 106 walked, 824 calls', async () => {
  const { GLM, LOOP } = await import(new URL('lib/glm.ts', web).href);
  assert.equal(LOOP.before + LOOP.twice + LOOP.after, GLM.layers);
  assert.equal(GLM.layers + LOOP.twice, 106);
  assert.equal((GLM.sparse + LOOP.twice) * GLM.topK, RUN['5.4'].calls);
  const css = readFileSync(new URL('components/Loop.module.css', web), 'utf8');
  assert.ok(css.includes('steps(106, end)') && css.includes('steps(54, end)') && css.includes('steps(52, end)'), 'the bright block takes one step a layer');
  assert.equal(LOOP.before + LOOP.twice, 54);
  assert.equal(LOOP.twice + LOOP.after, 52);
});

test('the note for AI readers names only pages that exist, and says what does not run yet', () => {
  const note = readFileSync(new URL('../public/llms.txt', web), 'utf8'), app = new URL('app/', web);
  const pages = [...note.matchAll(/\]\(https:\/\/quorumchamber\.com\/([a-z0-9-]+)\/\)/g)].map((m) => m[1]);
  assert.ok(pages.length >= 10);
  for (const p of pages) assert.ok(existsSync(new URL(`${p}/page.tsx`, app)), p);
  assert.match(note, /What doesn't run yet: GLM-5\.2/);
  assert.doesNotMatch(note, /\b(private|encrypted|decentralized|trustless|audited|profit|earn)\b/i);
});

test('what the page says a word moves is what the floor and a seat really send', async () => {
  const { ASKED_BYTES, EXPERT_BYTES } = await import(new URL('lib/fits.ts', web).href), { encodeInput, encodeOutput } = await import('../src/glm/runtime.ts'), { seatBytes } = await import('../src/glm/q4.ts');
  const x = new Float64Array(6144).fill(0.1);
  assert.equal(ASKED_BYTES, encodeInput(x).length + encodeOutput(x).length);
  assert.equal(EXPERT_BYTES, seatBytes());
  assert.ok(RUN['5.2'].calls * ASKED_BYTES < EXPERT_BYTES, 'a word of GLM-5.2 sends less than one expert weighs');
  assert.ok(Math.abs((RUN['5.4'].calls * ASKED_BYTES) / EXPERT_BYTES - 1) < 0.03, 'and one of GLM-5.4 as much');
});
