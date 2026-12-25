// One word of GLM-5.2's, handed out expert by expert to whoever comes by.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { json } from '../src/http.ts';
import { GlmRuntime } from '../src/glm/runtime.ts';
import { Crowd, both, crowdDoor, initials, wellKept, type WordFile } from '../src/real/crowd.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const right = Array.from({ length: 6 }, (_, i) => createHash('sha256').update(`answer ${i}`).digest().subarray(0, 8)), hex = (i: number) => right[i].toString('hex');
const FILE: WordFile = { text: 'one two', word: 'three', first: 3, per: 256, layers: 3, top: 2, vector: 4, experts: Buffer.from([7, 250, 0, 9, 31, 32]).toString('base64'), right: Buffer.concat(right).toString('base64'), run: null }, ASKED = Buffer.from('aaaabbbbcccc');
const open = (before?: string, clock?: () => number) => new Crowd(FILE, ASKED, before, clock);

test('experts are given out in the order the word went, each with what its layer asked', () => {
  const c = open(), got = Array.from({ length: 6 }, () => c.take());
  assert.deepEqual(got.map((g) => [g.at, g.layer, g.expert, g.seat, Buffer.from(g.asked, 'base64').toString()]), [[0, 3, 7, 7, 'aaaa'], [1, 3, 250, 250, 'aaaa'], [2, 4, 0, 256, 'bbbb'], [3, 4, 9, 265, 'bbbb'], [4, 5, 31, 543, 'cccc'], [5, 5, 32, 544, 'cccc']]);
  assert.deepEqual(c.board(), { word: 'three', of: 6, done: 0, cells: ' '.repeat(18), experts: FILE.experts, busy: [0, 1, 2, 3, 4, 5] });
  assert.equal(c.take().at, 0, 'when all are out, the one that was given out first goes to somebody else too');
});

test('only the right bytes count, once, and whoever was first may sign', () => {
  const c = open(), a = c.take(), b = c.take(), late = (c.take(), c.take(), c.take(), c.take(), c.take());
  assert.equal(late.at, 0);
  assert.deepEqual(c.finish(a.id, hex(1)), { same: false, first: false, done: 0 });
  assert.deepEqual(c.sign(a.id, 'ABC'), { ok: false, name: null }, 'nothing to sign yet');
  assert.deepEqual(c.finish(a.id, hex(0)), { same: true, first: true, done: 1 });
  assert.deepEqual(c.finish(late.id, hex(0)), { same: true, first: false, done: 1 });
  assert.deepEqual(c.sign(late.id, 'ZZZ'), { ok: false, name: null });
  assert.equal(c.kept.slice(0, 3), '---');
  assert.deepEqual([c.sign(a.id, 'kkk'), c.sign(a.id, 'ABCD'), c.sign(a.id, 'jh7'), c.sign(a.id, 'NEW')].map((s) => s!.name), [null, null, 'JH7', null]);
  assert.deepEqual([c.kept.slice(0, 6), c.view()], ['JH7   ', { word: 'three', of: 6, done: 1 }]);
  assert.equal(c.finish('nobody', hex(0)), null);
  assert.equal(c.take().at, b.at, 'an answered expert is not given out again while others are open');
});

test('our own checks leave nothing behind, and somebody who closed the page frees the expert', () => {
  let now = 0;
  const c = open(undefined, () => now), t = c.take(true);
  assert.deepEqual([t.at, c.finish(t.id, hex(0)), c.sign(t.id, 'ABC'), c.kept.trim(), c.board().busy], [0, { same: true, first: false, done: 0 }, { ok: true, name: 'ABC' }, '', []]);
  const gone = c.take();
  assert.deepEqual([gone.at, c.take().at], [0, 1]);
  now = 10 * 60_000 + 1;
  assert.deepEqual([c.take().at, c.finish(gone.id, hex(0))], [0, null]);
});

test('the board survives a restart, and two savings of it are put together', () => {
  const c = open('ABC---            ');
  assert.deepEqual([c.done, c.take().at], [2, 2]);
  for (const bad of [undefined, 'ABC', 'ab            ', `${'ABC'.repeat(5)}a b`, 7]) assert.equal(open(bad as string).done, 0);
  assert.equal(both('ABC---      ---   ', '---DEFGHI         '), 'ABCDEFGHI   ---   ');
  assert.equal(both(undefined, 'ABC'), 'ABC');
  assert.deepEqual([wellKept('ABC   ---', 3), wellKept('ABC  ----', 3), initials(' yo1 '), initials('é12'), initials(5)], [true, false, 'YO1', null, null]);
  assert.throws(() => new Crowd(FILE, Buffer.from('aaaa')), /not whole/);
  const all = open('ABC'.repeat(6));
  assert.ok(all.take().at < 6, 'once all are in, somebody may still answer one again');
});

test('a page finds it on the floor, and reads the board the way it is kept', async (t) => {
  const c = open(), s = createServer((req, res) => void crowdDoor(req, res, req.url!, c).then((was) => was || json(res, 404, {}))).listen(0, '127.0.0.1');
  t.after(() => s.close());
  await new Promise((ok) => s.once('listening', ok));
  const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1/600`, post = async (what: string, body: string) => { const r = await fetch(`${at}/${what}`, { method: 'POST', body }); return [r.status, await r.json()] as const; };
  const [, g] = await post('take', '{}');
  assert.equal((await post('done', JSON.stringify({ id: g.id, print: hex(0) })))[1].first, true);
  assert.deepEqual(await post('sign', JSON.stringify({ id: g.id, name: 'qrm' })), [200, { ok: true, name: 'QRM' }]);
  assert.deepEqual([(await post('done', '{"id":"x"}'))[0], (await post('take', '{'))[0], (await post('nothing', '{}'))[0], (await post('take', 'null'))[0]], [404, 400, 404, 200]);
  const b = await (await fetch(at)).json(), { cellsOf, layerOf, typed } = await site('six.ts');
  assert.deepEqual([b.done, cellsOf(b.cells), b.busy], [1, ['QRM', null, null, null, null, null], [1]]);
  assert.deepEqual([cellsOf('---ABC   '), typed('a-b!9z'), layerOf(['', null]), layerOf([...Array(8).fill(''), null]), layerOf([''])], [['', 'ABC', null], 'AB9', 3, 4, null]);
});

test('a browser answers for an expert of GLM-5.2’s size with the bytes this package gives', async () => {
  const { solve, GLM52, OF } = await site('six.ts'), { madeUpSeat, madeUpInput } = await site('trial.ts'), { encodeInput } = await import('../src/glm/runtime.ts');
  const blob: Uint8Array = madeUpSeat(), x = encodeInput(madeUpInput()), here = new GlmRuntime('GLM-5.2');
  here.sit(5, blob);
  const out = here.answer([5], x)!, got = await solve(5, blob, Buffer.from(x).toString('base64'));
  assert.deepEqual([got.print, got.bytes, OF, GLM52.hidden], [createHash('sha256').update(out).digest('hex').slice(0, 16), 12_292, 600, 6144]);
});

test('the word itself: 600 different experts, each with a question of the right size', { skip: !existsSync(new URL('../proof/word-600.json', import.meta.url)) }, () => {
  const c = Crowd.read(new URL('../proof/word-600.json', import.meta.url).pathname);
  assert.deepEqual([c.of, c.f.word, c.f.text], [600, 'members', 'A quorum is the minimum number of']);
  const first = c.take();
  assert.equal(Buffer.from(first.asked, 'base64').length, 12_292);
  const experts = [...Buffer.from(c.f.experts, 'base64')], layers = Array.from({ length: 75 }, (_, l) => experts.slice(l * 8, l * 8 + 8));
  assert.ok(layers.every((l) => l.every((e, i) => !i || e > l[i - 1])), 'eight different ones a layer, in order');
});
