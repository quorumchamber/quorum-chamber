import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
// @ts-expect-error a plain script, run by the build
import { DOORS, door, onDial as said } from '../../web/devtools/doors.mjs';
import { doorTo } from '../../web/src/lib/doors.ts';
import { DIAL, dial, onDial, than } from '../../web/src/lib/pace.ts';
import { friendIn } from '../../web/src/lib/predictable.ts';
import { after, OF, TOP } from '../../web/src/lib/six.ts';
import { wish } from '../../web/src/lib/sit.ts';
import { friendOf, SEATS } from '../../web/src/lib/which.ts';

type Door = { page: 'predictable' | 'which' | 'sit' | '600' | 'fast'; count: number };
const six = JSON.parse(readFileSync(new URL('../../web/src/data/six.json', import.meta.url), 'utf8')) as number[];
const read = { predictable: friendIn, which: friendOf, sit: (q: string) => wish(q).by, '600': after, fast: than }, all = DOORS as Door[];
const tag = (html: string, name: string) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1];

test('every percent, every seat and every time has a door', () => assert.deepEqual(all.map((d) => [d.page, d.count]), [['predictable', 101], ['which', SEATS], ['sit', SEATS], ['600', OF], ['fast', DIAL]]));

test('a door says its number, shows its own picture and leads to a page that reads the number', () => {
  for (const d of all) for (const n of [0, 1, 58, d.count - 1]) {
    const html = door(d, n), to = html.match(/location\.replace\("([^"]+)"\)/)?.[1] ?? '';
    assert.equal(tag(html, 'og:url'), doorTo(d.page, n));
    // The 600 go by which expert it is and in which layer, a time by its seconds, the others by the number itself.
    for (const said of d.page === '600' ? [six[n]!, 3 + Math.floor(n / TOP)] : [d.page === 'fast' ? onDial(n) : n]) assert.match(tag(html, 'og:title')!, new RegExp(`\\b${said.toLocaleString('en-US')}\\b`));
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

test('the experts on the doors are the ones GLM-5.2 asked', () => {
  const word = JSON.parse(readFileSync(new URL('../proof/word-600.json', import.meta.url), 'utf8')) as { experts: string };
  assert.deepEqual(six, [...Buffer.from(word.experts, 'base64')]);
  for (const bad of ['', '?after=', '?after=600', '?after=-1', '?after=1e2', '?after=17x']) assert.equal(after(bad), null, bad);
});

test('a time keeps its number on the way through a link', () => {
  for (let n = 0; n < DIAL; n++) assert.equal(said(n), onDial(n));
  for (const [secs, n, shown] of [[0.004, 0, 'under 0.01'], [0.13, 13, '0.13'], [0.206, 21, '0.21'], [0.994, 99, '0.99'], [0.997, 100, '1.0'], [1, 100, '1.0'], [2.44, 114, '2.4'], [9.94, 189, '9.9'], [40, 190, 'over 10']] as const) { assert.equal(dial(secs), n); assert.equal(onDial(n), shown); }
  for (const bad of ['', '?than=', '?than=191', '?than=-1', '?than=1e2', '?than=0.13']) assert.equal(than(bad), null, bad);
});
