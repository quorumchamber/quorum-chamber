import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const web = new URL('../../web/', import.meta.url), lib = '../../web/src/lib/shipped';

test('what shipped is in order, after launch, and every line goes to a page that exists', async () => {
  const { SHIPPED, LAUNCH, hour } = await import(lib);
  const times = SHIPPED.map((x: { at: string }) => Date.parse(x.at));
  assert.ok(times.every((t: number, i: number) => t >= Date.parse(LAUNCH) && (!i || t >= times[i - 1])));
  assert.equal(new Set(SHIPPED.map((x: { title: string }) => x.title)).size, SHIPPED.length);
  assert.equal(hour(LAUNCH), 0);
  const all = ['components', 'app/seat', 'app/live', 'app/atlas'].map((d) => new URL(`src/${d}/`, web));
  for (const { href } of SHIPPED) {
    if (!href.startsWith('/')) { assert.match(href, /^https:/); continue; }
    const [path, hash] = href.split('#');
    assert.ok(existsSync(new URL(`src/app${path}page.tsx`, web)), href);
    if (!hash || path === '/atlas/') continue; // the atlas reads its own hash
    assert.ok(all.some((d) => readdirSync(d).some((f) => f.endsWith('.tsx') && readFileSync(new URL(f, d), 'utf8').includes(`id="${hash}"`))), href);
  }
});
