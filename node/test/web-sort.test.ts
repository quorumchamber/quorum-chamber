// /sort/: what counts as a line, which names count, how a long list is sent, and the formula for a spreadsheet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as floor from '../src/real/sort.ts';

const web = new URL('../../web/src/', import.meta.url), { asking, AT_ONCE, CODE, kindsOf, linesOf, MOST_KINDS, MOST_LINES, NAME, sortAll, TRIES } = await import(new URL('lib/sort.ts', web).href);

test('the page says what the floor asks, and keeps to what it takes', () => {
  assert.deepEqual(asking(['a b', 'c']), floor.asking(['a b', 'c']));
  assert.deepEqual([AT_ONCE, MOST_KINDS, NAME], [floor.MOST_LINES, floor.MOST_KINDS, floor.NAME]);
  for (const t of TRIES) assert.deepEqual(floor.sortingOf({ kinds: t.kinds, lines: t.lines }), { kinds: t.kinds, lines: t.lines });
  const kept = JSON.parse(readFileSync(new URL('data/sort.json', web), 'utf8')) as { said: [number, number][] };
  assert.equal(kept.said.length, TRIES[0].lines.length);
  assert.ok(kept.said.every(([k, sure]) => TRIES[0].kinds[k] && sure > 0 && sure <= 1));
});

test('a line is its words, without the dash, the box or the number of the list, and knows its place', () => {
  const text = '1. fix the page\r\n- call mom\n\n  3) [x] buy milk  \n* • tea\n2026 was fine\n-5 degrees\n   \n[ ] rest', lines = linesOf(text);
  assert.deepEqual(lines.map((l: { text: string }) => l.text), ['fix the page', 'call mom', 'buy milk', 'tea', '2026 was fine', '-5 degrees', 'rest']);
  for (const l of lines) assert.equal(text.slice(l.from, l.to), l.text);
  assert.equal(linesOf(Array(500).fill('x').join('\n')).length, MOST_LINES);
});

test('empty names and names that are there already don’t count, and every kind knows its tray', () => {
  assert.deepEqual(kindsOf(['', ' late  delivery ', 'Spam', 'spam', 'ok']), { names: ['late delivery', 'Spam', 'ok'], at: [1, 2, 4] });
});

test('a long list goes a hundred at a time, and an answer that breaks off is no answer', async () => {
  const sent: number[] = [], got: string[] = [], lines = Array.from({ length: 230 }, (_, i) => `line ${i}${'!'.repeat(i === 7 ? 500 : 0)}`);
  await sortAll(lines, ['a', 'b'], async ({ lines }: { lines: string[] }, on: { line(d: object): void; done(): void }) => {
    assert.ok(lines.every((l) => l.length <= floor.LINE));
    sent.push(lines.length); lines.forEach((l, i) => on.line({ i, kind: i ? i % 2 : null, sure: 0.9 })); on.done();
  }, (i: number, s: { kind: number }) => { got[i] = `${i}:${s.kind}`; }, () => {});
  assert.deepEqual(sent, [100, 100, 30]);
  assert.deepEqual([got[0], got[1], got[102], got[229]], [undefined, '1:1', '102:0', '229:1']);
  await assert.rejects(sortAll(['x'], ['a', 'b'], async () => {}, () => {}, () => {}), /cut short/);
});

test('the formula sends a column and gives one back, also for a single cell', () => {
  const sent: { url: string; body: { kinds: string[]; lines: string[]; stream: boolean } }[] = [];
  const UrlFetchApp = { fetch: (url: string, o: { payload: string }) => { const body = JSON.parse(o.payload); sent.push({ url, body }); return { toString: () => JSON.stringify({ lines: body.lines.map((l: string) => (l ? { kind: body.kinds[0].trim(), sure: 1 } : { kind: null })) }) }; } };
  const KIND = new Function('UrlFetchApp', `${CODE['Google Sheets'](['late', 'say "hi"'])}\nreturn KIND;`)(UrlFetchApp);
  assert.deepEqual(KIND([['a'], [''], [7]], 'late, praise'), [['late'], [null], ['late']]);
  assert.deepEqual(KIND('just one', 'x,y'), [['x']]);
  assert.deepEqual(sent.map((s) => s.body), [{ kinds: ['late', ' praise'], lines: ['a', '', '7'], stream: false }, { kinds: ['x', 'y'], lines: ['just one'], stream: false }]);
  assert.ok(sent[0].url === 'https://quorumchamber.com/v1/sort' && typeof floor.sortingOf(sent[0].body) === 'object');
});
