// /table/: reading a table while it's written, finding where its cells were cut from, and what goes to a spreadsheet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formOf } from '../src/form.ts';

const web = new URL('../../web/src/', import.meta.url);
const { askAll, askOf, csv, cuts, LONGEST, MOST_COLUMNS, named, once, partsOf, restOf, rowsIn, sheet, tableOf, TRIES } = await import(new URL('lib/table.ts', web).href);
type Part = { at: number; text: string; said: string; rest?: true };
const whole = (text: string, said: string): Part[] => [{ at: 0, text, said }];
const words = (text: string, said: string) => tableOf(whole(text, said)).map((r: { cuts: ([number, number] | null)[] }) => r.cuts.map((c) => c && text.slice(...c)));

test('rows are there while they are written, and the last cell is half of one', () => {
  const said = '[{"who":"Ann \\"A\\" Lee","due":"Fri: 9"},{"who":"Bo","due":"\\u00e9t\\u00e9"}]';
  assert.deepEqual(rowsIn(said), [['Ann "A" Lee', 'Fri: 9'], ['Bo', 'été']]);
  for (let i = 0; i <= said.length; i++) for (const [k, row] of rowsIn(said.slice(0, i)).entries()) row.forEach((c: string, j: number) => assert.ok(rowsIn(said)[k][j].startsWith(c), `${i}: ${c}`));
  assert.deepEqual(rowsIn(said.slice(0, 20)), [['Ann "A" L']]);
  const half = tableOf(whole('Ann, Annabel', '[{"who":"Ann'), true);
  assert.deepEqual(half, [{ cells: ['Ann'], cuts: [null] }], 'it may still become Annabel');
});

test('a cell is found where its row is, with the marks and small words the model left out', () => {
  const text = 'Yoga is with Hana in room 4. Boxing moved to room 2. Pilates: Hana, room 4 as well, $1,280.50 for the year. Then 12.50 and 12';
  const got = cuts(text, [['Yoga', 'Hana', '4'], ['Boxing', '', '2'], ['pilates', 'Hana', '4'], ['x', '1280.50', '12']]);
  const at = got.map((r: ([number, number] | null)[]) => r.map((c) => c && text.slice(...c)));
  assert.deepEqual(at, [['Yoga', 'Hana', '4'], ['Boxing', null, '2'], ['Pilates', 'Hana', '4'], [null, '1,280.50', '12']]);
  assert.notDeepEqual(got[0][1], got[2][1], 'the second Hana is another place');
  assert.equal(got[3][2][0], text.length - 2, '12 is not the start of 12.50');
  assert.deepEqual(words('the kitchen is tiny, 1 May, draft of a contract', '[{"a":"tiny kitchen","b":"May 1","c":"draft contract","d":"two kitchens"}]'), [['kitchen is tiny', '1 May', 'draft of a contract', null]]);
  assert.deepEqual(words('İstanbul or “Köln”', '[{"a":"Köln","b":"istanbul"}]')[0][0], 'Köln');
});

test('what it says a second time about the same thing goes, two things that look alike stay', () => {
  assert.deepEqual(once('gyoza, too salty. ramen', [['gyoza', 'too salty'], ['ramen', ''], ['gyoza', 'too salty']]), [['gyoza', 'too salty'], ['ramen', '']]);
  assert.equal(once('coffee 3.50, tea, coffee 3.50', [['coffee', '3.50'], ['tea', ''], ['coffee', '3.50']]).length, 3);
  assert.deepEqual(once('x', [['', ' ']]), []);
});

test('a longer text goes in parts that end where a line or a sentence does, and nothing of it is lost', () => {
  const text = Array.from({ length: 24 }, (_, i) => `Thing ${i} costs ${i * 3} and is in room ${i % 5}.${i % 4 === 3 ? '\n' : ' '}`).join('');
  const parts = partsOf(text);
  assert.ok(parts.length > 1 && parts.every((p: Part) => p.text.length <= 350 && text.slice(p.at, p.at + p.text.length) === p.text && /[.]\s*$/.test(p.text)));
  assert.equal(parts.map((p: Part) => p.text).join(''), text);
  assert.equal(partsOf('a'.repeat(1000)).map((p: Part) => p.text).join('').length, 1000);
  assert.equal(partsOf('short').length, 1);
});

test('when it stops after the first thing it is asked about the rest, and what it makes up there is left out', async () => {
  const text = 'The Moles play at 8, then Lizard Club at 9 for an hour and Mira Sol closes at 10:30. Please bring your own cup!', parts = partsOf(text), asked: string[] = [];
  await askAll(parts, async (p: Part) => { asked.push(p.text); p.said = asked.length === 1 ? '[{"band":"The Moles","start":"8"}]' : asked.length === 2 ? '[{"band":"Lizard Club","start":"9"},{"band":"Mira Sol","start":"10:30"},{"band":"cup","start":"noon"}]' : '[{"band":"you","start":""}]'; });
  assert.deepEqual(asked, [text, text.slice(text.indexOf('then Lizard'))]);
  assert.deepEqual(tableOf(parts).map((r: { cells: string[] }) => r.cells), [['The Moles', '8'], ['Lizard Club', '9'], ['Mira Sol', '10:30']]);
  assert.equal(restOf({ at: 0, text, said: '[]' }), null, 'nothing found is an answer too');
  assert.equal(restOf({ at: 0, text: 'milk 2, and thanks for doing this for us', said: '[{"a":"milk"}]' }), null);
});

test('it goes to a spreadsheet as cells, and never as a formula', () => {
  assert.equal(sheet(['a', 'b'], [['1\t2', '=HYPERLINK("x")'], ['-5', '@me']]), "a\tb\n1 2\t'=HYPERLINK(\"x\")\n-5\t'@me");
  assert.equal(csv(['a', 'b'], [['x, "y"', '+1 555'], ['-', '']]), "\uFEFFa,b\r\n\"x, \"\"y\"\"\",+1 555\r\n'-,\r\n");
});

test('the form of a question is one the floor takes, whatever the columns are called', () => {
  assert.deepEqual(named([' a ', '', 'a', 'a', 'b']), ['a', 'a 2', 'a 3', 'b']);
  for (const t of TRIES) {
    assert.ok(t.text.length <= LONGEST && t.columns.length <= MOST_COLUMNS);
    assert.doesNotThrow(() => formOf(askOf(t.text, t.columns).form));
  }
  assert.doesNotThrow(() => formOf(askOf('x', ['"quoted" \\ name', '\uac00\uaca9', '__proto__x']).form));
});

test('the page opens with an answer the demo really gave, and says how it came about', () => {
  const kept = JSON.parse(readFileSync(new URL('data/table.json', web), 'utf8')) as { tokens: [string, number][]; trips: number };
  const rows = tableOf(whole(TRIES[0].text, kept.tokens.map((t) => t[0]).join('')));
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r: { cells: string[] }) => r.cells.length === TRIES[0].columns.length));
  assert.equal(kept.tokens.filter((t) => t[1] === 1).length + 1, kept.trips, 'each one asked is a trip, and in the last one it says that it is done');
});

test('the code for a program names its columns the way Python can', async () => {
  const { CODE, fieldsOf } = await import(new URL('lib/tableCode.ts', web).href);
  assert.deepEqual(fieldsOf(['invoice', 'Total due', 'total due', 'class', '\uac00\uaca9', '2nd']), ['invoice: str', 'total_due: str = Field(alias="Total due")', 'total_due_3: str = Field(alias="total due")', 'field_4: str = Field(alias="class")', 'field_5: str = Field(alias="\uac00\uaca9")', 'field_6: str = Field(alias="2nd")']);
  assert.ok(!CODE.Python(['invoice', 'client']).includes('Field')); assert.match(CODE.Python(['due by']), /import BaseModel, Field\n/);
  assert.match(CODE.JavaScript(['a "b"']), /const columns = \["a \\"b\\""\];/);
});
