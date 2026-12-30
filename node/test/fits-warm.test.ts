import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fitsSays, readyIn, share } from '../src/fits.ts';
import { POEM } from '../src/poem-calls.ts';
import { held } from '../../web/src/lib/crew.ts';
import { part, warm, WARM_SIZES } from '../../web/src/lib/warm.ts';

const site = JSON.parse(readFileSync(new URL('../../web/src/data/poem.json', import.meta.url), 'utf8')) as { words: { word: string }[]; picks: string };

test("the CLI carries the same GLM-5.2 calls as the site's poem", () => {
  assert.equal(POEM.picks, site.picks);
  assert.equal(POEM.words, site.words.length);
  assert.equal(POEM.second, site.words.findIndex((w) => w.word === '\n') + 1);
});

test('fits says the same share of the next word as /poem does, size for size', () => {
  const picks = Uint8Array.from(Buffer.from(site.picks, 'base64'));
  for (const gb of [...WARM_SIZES, 48, 96]) {
    const { seats } = held([{ gb, name: '' }]);
    assert.equal(share(gb).experts, seats, `${gb} GB`);
    assert.equal(readyIn(seats), part(warm(picks, seats), POEM.second), `${gb} GB`);
  }
  assert.deepEqual([8, 16, 24, 32, 64, 128].map((gb) => readyIn(share(gb).experts)), [27, 37, 45, 49, 63, 69]);
});

test('the line shows for one computer that holds part of GLM-5.2, and nowhere else', () => {
  const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(plain(fitsSays([24], true)), /With those, 45% of what each word needs would already be in memory\./);
  assert.match(plain(fitsSays([24], true)), /two lines of a poem/);
  for (const gb of [[512], [16, 24]]) assert.doesNotMatch(plain(fitsSays(gb)), /already be in memory|two lines of a poem/);
});
