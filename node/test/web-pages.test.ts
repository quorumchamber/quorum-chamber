// The site's list of pages for search engines, and the sums on its pages about running GLM-5.2 and GLM-5.4.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const web = new URL('../../web/src/', import.meta.url);
const { fits, MEMORY, RUN, WHOLE_GB, WORD_GB } = await import(new URL('lib/fits.ts', web).href);

test('every page is on the list for search engines, and nothing else is', () => {
  const app = new URL('app/', web), listed = [...readFileSync(new URL('sitemap.ts', app), 'utf8').match(/PAGES = \[(.*)\]/)![1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
  const there = readdirSync(app, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/page.tsx`, app))).map((d) => `${d.name}/`);
  assert.deepEqual([...listed].sort(), ['', ...there].sort());
});

test('what a computer holds of GLM-5.2', () => {
  assert.equal(Math.round(WHOLE_GB), 404);
  assert.equal(Math.round(WORD_GB), 12);
  assert.deepEqual(fits(16), { alone: false, seats: 800, share: 800 / 19_200, computers: 26 });
  assert.deepEqual(fits(512), { alone: true, seats: 19_200, share: 1, computers: 1 });
  assert.deepEqual(Object.values<{ name: string; calls: number }>(RUN).map((m) => [m.name, m.calls]), [['GLM-5.2', 600], ['GLM-5.4', 824]]);
  for (const gb of MEMORY) {
    const f = fits(gb);
    assert.equal(f.alone, f.computers === 1);
    assert.ok(f.computers * gb >= WHOLE_GB && (f.computers - 1) * gb < WHOLE_GB, `${gb} GB`);
  }
  // Only a computer that also has room for the shared part holds it alone.
  assert.ok(!fits(400).alone && fits(400).seats === 19_200 && fits(400).computers === 2);
});
