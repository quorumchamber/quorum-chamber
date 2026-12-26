// The group page: a crew fits in a link, comes back the same from it, and adds up to what the other pages say.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const web = new URL('../../web/src/', import.meta.url);
const { crewOf, held, listed, slices, tidy, written, MOST } = await import(new URL('lib/crew.ts', web).href);
const { fits, LING, LING_EXPERT_BYTES, LING_PARAMS, MEMORY } = await import(new URL('lib/fits.ts', web).href);
const of = (...gb: number[]) => gb.map((g) => ({ gb: g, name: '' }));

test('a crew goes into a link and comes back', () => {
  const crew = [{ gb: 16, name: 'Kim' }, { gb: 64, name: 'Søren' }, { gb: 8, name: '' }, { gb: 512, name: 'Big one 🐢' }];
  assert.deepEqual(crewOf(`#${written(crew)}`, MEMORY), crew);
  assert.equal(written(of(16, 8)), '16~8');
  assert.deepEqual(crewOf('', MEMORY), []);
});

test('a link somebody wrote by hand can only name computers', () => {
  assert.deepEqual(crewOf('#0~16.%3Cb%3Ehi%3C%2Fb%3E~x~99999~32.%E0%A4%A', MEMORY), [{ gb: 16, name: 'bhib' }, { gb: 32, name: '' }]);
  assert.deepEqual(crewOf('#36.Ada~192~11~4~4096~-8', MEMORY), [{ gb: 36, name: 'Ada' }, { gb: 192, name: '' }, { gb: 11, name: '' }, { gb: 4, name: '' }]);
  assert.deepEqual(held(of(4)), { gb: 4, whole: false, seats: 200, share: fits(4).share, more: 26 });
  assert.equal(crewOf(`#${Array(200).fill('8').join('~')}`, MEMORY).length, MOST);
  assert.equal(tidy('  a  very long name that goes on '), 'a very long name');
  assert.equal([...tidy('🐢'.repeat(40))].length, 16);
});

test('it adds up to what one computer with all that memory would hold', () => {
  assert.deepEqual(held(of(16)), { gb: 16, whole: false, seats: 800, share: fits(16).share, more: 25 });
  assert.deepEqual(held([]), { gb: 0, whole: false, seats: 0, share: 0, more: 26 });
  assert.equal(held(of(...Array(26).fill(16))).whole, true);
  assert.equal(held(of(...Array(25).fill(16))).more, 1);
  assert.equal(held(of(256, 128, 32)).whole, true);
  for (const crew of [of(8, 16, 64), of(...Array(26).fill(16)), of(512, 8)]) {
    const parts = slices(crew);
    assert.equal(parts.at(-1).to, held(crew).seats);
    parts.forEach((p: { from: number; to: number }, i: number) => assert.equal(p.from, i ? parts[i - 1].to : 0));
  }
});

test('Ling-3.3-flash is added up from the shapes its makers published', async () => {
  const { matrixBytes } = await import('../src/glm/pack4.js'), params = 3 * 4096 * 1280;
  assert.equal(LING_EXPERT_BYTES, 2 * matrixBytes(1280, 4096) + matrixBytes(4096, 1280));
  assert.deepEqual([LING.seats, LING.rows * LING.topK, (LING_EXPERT_BYTES / 1e6).toFixed(1), Math.round(LING.wholeGB)], [34_816, 544, String(LING.expertMB), 303]);
  assert.equal(((LING.seats * params) / LING_PARAMS).toFixed(2), '0.97');
  // What the shared part would take at GLM-5.2's bytes a parameter.
  assert.equal(Math.round((LING_PARAMS - LING.seats * params) * (18.5e9 / (753_329_940_480 - 19_200 * 3 * 6144 * 2048)) / 1e9), LING.floorGB);
  assert.deepEqual(fits(16, LING), { alone: false, seats: 1904, share: 1904 / 34_816, computers: 19 });
  assert.equal(held(of(...Array(19).fill(16)), 16, LING).whole, true);
  assert.equal(held(of(...Array(18).fill(16)), 16, LING).more, 1);
  assert.equal(slices(of(16, 64), LING).at(-1).to, held(of(16, 64), 16, LING).seats);
});

test('who is in, in words', () => {
  assert.equal(listed(of(8)), 'One computer is');
  assert.equal(listed(of(8, 8)), '2 computers are');
  assert.equal(listed([{ gb: 8, name: 'Kim' }]), 'Kim is');
  assert.equal(listed([{ gb: 8, name: 'Kim' }, { gb: 8, name: '' }]), 'Kim and one more are');
  assert.equal(listed(['A', 'B', 'C', 'D', 'E'].map((name) => ({ gb: 8, name }))), 'A, B, C and 2 more are');
});
