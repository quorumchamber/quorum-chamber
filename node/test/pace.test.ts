// How long visitors' computers took, counted into bins and nothing else.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { json } from '../src/http.ts';
import { BINS, binOf, countOf, Pace, paceDoor, wellPaced } from '../src/real/pace.ts';

const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);

test('a time hears how many before it were slower, and is counted after that', () => {
  const p = new Pace();
  assert.deepEqual(p.take(130, 'mac'), { others: 0, slower: 0, counted: true });
  assert.deepEqual(p.take(900, 'iphone'), { others: 1, slower: 0, counted: true });
  assert.deepEqual(p.take(60, 'windows'), { others: 2, slower: 2, counted: true });
  assert.deepEqual(p.take(131, 'mac'), { others: 3, slower: 1, counted: true }, 'as fast as another is not faster');
  assert.deepEqual(p.take(50, 'mac', true), { others: 4, slower: 4, counted: false }, 'a second go changes nothing');
  assert.equal(p.view().done, 4);
  assert.equal(p.by.mac![binOf(130)], 2);
});

test('what no computer takes is turned away, and an unknown kind is counted as other', () => {
  const p = new Pace();
  for (const ms of [0, -1, NaN, Infinity, 700_000, '130', null, undefined]) assert.equal(p.take(ms, 'mac'), null, String(ms));
  p.take(1, 'toaster'); p.take(500_000, 'constructor');
  assert.deepEqual(Object.keys(p.by), ['other']);
  assert.deepEqual([p.by.other![0], p.by.other![BINS - 1]], [1, 1]);
});

test('a flood is answered and not counted', () => {
  let t = 0;
  const p = new Pace(undefined, () => t);
  for (let i = 0; i < 200; i++) p.take(100, 'linux');
  assert.equal(p.view().done, 60);
  t = 60_000;
  assert.equal(p.take(100, 'linux')!.counted, true);
});

test('counts go on after a restart, and a broken file starts from nothing', () => {
  const a = new Pace();
  a.take(130, 'mac'); a.take(400, 'android');
  const kept = JSON.parse(JSON.stringify(a.by)), b = new Pace(kept);
  b.take(130, 'mac');
  assert.equal(b.view().done, 3);
  assert.equal(countOf(kept), 2, 'the saved counts are not touched');
  for (const bad of [null, [1], { mac: [1] }, { mac: new Array(BINS).fill(-1) }, { toaster: new Array(BINS).fill(0) }]) { assert.equal(wellPaced(bad), false); assert.equal(new Pace(bad as never).view().done, 0); }
});

test('the page and the floor agree on the bins, and the page reads what the floor says', async () => {
  const p = new Pace(), server = createServer(async (req, res) => { if (!(await paceDoor(req, res, new URL(req.url!, 'http://x').pathname, p))) json(res, 404, {}); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/pace`, post = (b: unknown) => fetch(url, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) });
  const web = await site('pace.ts');
  for (const ms of [88, 130, 131, 420, 2600]) assert.equal((await post({ ms, kind: 'mac' })).status, 200);
  assert.equal((await post({ ms: 'fast' })).status, 400);
  assert.equal((await post('nonsense')).status, 400);
  assert.equal((await post('x'.repeat(400)).catch(() => ({ status: 400 }))).status, 400);
  const b = web.readBoard(await (await fetch(url)).json());
  assert.equal(b.done, 5);
  assert.equal(b.all[binOf(130)], 2);
  const mid = web.middle(b.by.mac);
  assert.ok(mid > 115 && mid < 155, String(mid));
  assert.equal(web.readBoard({ by: 1 }), null);
  for (let bin = 0; bin < BINS; bin++) assert.equal(binOf(web.startOf(bin) * 1.01), bin);
  server.close();
});

test('a link carries the time, to a hundredth below a second and a tenth above', async () => {
  const web = await site('pace.ts');
  for (const [s, n, says] of [[0.004, 0, 'under 0.01'], [0.13, 13, '0.13'], [0.206, 21, '0.21'], [0.994, 99, '0.99'], [0.996, 100, '1.0'], [1, 100, '1.0'], [1.44, 104, '1.4'], [9.96, 190, 'over 10'], [44, 190, 'over 10']] as const) { assert.equal(web.dial(s), n, String(s)); assert.equal(web.onDial(n), says); }
  assert.deepEqual([web.than('?than=13'), web.than('?than=190'), web.than('?than=191'), web.than('?than=x'), web.than('')], [13, 190, null, null, null]);
});

test('kinds of computer', async () => {
  const { kindOf } = await site('pace.ts');
  for (const [ua, touch, kind] of [['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0, 'mac'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5, 'ipad'], ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)', 5, 'iphone'], ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, 'windows'], ['Mozilla/5.0 (Linux; Android 16; K)', 5, 'android'], ['Mozilla/5.0 (X11; Linux x86_64)', 0, 'linux'], ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)', 0, 'other']] as const) assert.equal(kindOf(ua, touch), kind, ua);
});
