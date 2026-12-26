// The front page's first line leads on to what the newest post is about.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LATEST, latestAt } from '../../web/src/lib/latest.ts';

test('the newest post that is out leads on, and every one of them leads to a page of ours', () => {
  const times = LATEST.map((x) => Date.parse(x.from)), map = readFileSync(new URL('../../web/src/app/sitemap.ts', import.meta.url), 'utf8');
  assert.ok(times.every((t, i) => Number.isFinite(t) && (!i || t < times[i - 1])), 'the newest first');
  for (const x of LATEST) {
    assert.ok(x.text.length <= 40, `${x.text} is too long for a phone`);
    assert.ok(map.includes(`'${x.href.replace(/^\/|\/$/g, '')}'`) || map.includes(`'${x.href}'`), x.href);
  }
  assert.equal(latestAt(times[1] - 1), LATEST[2]);
  assert.equal(latestAt(times[1]), LATEST[1]);
  assert.equal(latestAt(times[0] + 9e9), LATEST[0]);
  assert.equal(latestAt(0), LATEST.at(-1));
});
