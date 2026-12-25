import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
// @ts-expect-error a plain script, run by the build
import { DOORS, door } from '../../web/devtools/doors.mjs';
import { doorTo } from '../../web/src/lib/doors.ts';
import { friendIn } from '../../web/src/lib/predictable.ts';
import { wish } from '../../web/src/lib/sit.ts';
import { friendOf, SEATS } from '../../web/src/lib/which.ts';

type Door = { page: 'predictable' | 'which' | 'sit'; count: number };
const read = { predictable: friendIn, which: friendOf, sit: (q: string) => wish(q).by }, all = DOORS as Door[];
const tag = (html: string, name: string) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1];

test('every percent and every seat has a door', () => assert.deepEqual(all.map((d) => [d.page, d.count]), [['predictable', 101], ['which', SEATS], ['sit', SEATS]]));

test('a door says its number, shows its own picture and leads to a page that reads the number', () => {
  for (const d of all) for (const n of [0, 1, 58, d.count - 1]) {
    const html = door(d, n), to = html.match(/location\.replace\("([^"]+)"\)/)?.[1] ?? '';
    assert.equal(tag(html, 'og:url'), doorTo(d.page, n));
    assert.match(tag(html, 'og:title')!, new RegExp(`\\b${n.toLocaleString('en-US')}\\b`));
    assert.equal(tag(html, 'og:image'), `https://quorumchamber.com/doors/${d.page}/${n}.webp`);
    assert.equal(tag(html, 'twitter:image'), tag(html, 'og:image'));
    assert.equal(tag(html, 'twitter:card'), 'summary_large_image');
    assert.equal(to.startsWith(`/${d.page}/?`), true);
    assert.equal(read[d.page](to.slice(to.indexOf('?'))), n);
    assert.equal(html.includes(`<a href="${to}">`), true);
  }
});

test('there is one picture for each door and nothing else', () => {
  for (const d of all) {
    const dir = new URL(`../../web/public/doors/${d.page}/`, import.meta.url);
    assert.equal(existsSync(dir), true);
    assert.deepEqual(readdirSync(dir).sort(), Array.from({ length: d.count }, (_, n) => `${n}.webp`).sort());
    for (const f of readdirSync(dir)) { const { size } = statSync(new URL(f, dir)); assert.equal(size > 3000 && size < 60_000, true, `${f} is ${size} bytes`); }
  }
});
