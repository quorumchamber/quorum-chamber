// /table/: reading a table while it's written, finding where its cells were cut from, and what goes to a spreadsheet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formOf } from '../src/form.ts';
import { grid } from '../src/real/term.ts';
import { randomChamber } from './random-moe.ts';

const web = new URL('../../web/src/', import.meta.url);
const { askAll, askOf, csv, cuts, LONGEST, MOST_COLUMNS, named, once, over, partsOf, real, restOf, rowsIn, sheet, tableOf, TRIES } = await import(new URL('lib/table.ts', web).href);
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
  const { CODE, fieldsOf, fileUrl } = await import(new URL('lib/tableCode.ts', web).href);
  assert.deepEqual(fieldsOf(['invoice', 'Total due', 'total due', 'class', '\uac00\uaca9', '2nd']), ['invoice: str', 'total_due: str = Field(alias="Total due")', 'total_due_3: str = Field(alias="total due")', 'field_4: str = Field(alias="class")', 'field_5: str = Field(alias="\uac00\uaca9")', 'field_6: str = Field(alias="2nd")']);
  assert.ok(!CODE.Python(['invoice', 'client']).includes('Field')); assert.match(CODE.Python(['due by']), /import BaseModel, Field\n/);
  assert.equal(fileUrl(['invoice', 'due by', "it's $5, (x)", '\uac00\uaca9']), "https://quorumchamber.com/ask/table/invoice,due+by,it%27s+%245+%28x%29,%EA%B0%80%EA%B2%A9");
  assert.equal(CODE.Terminal(['a', 'b c']).match(/ask\/table\/a,b\+c(?=\n|$)/g)?.length, 2); assert.match(CODE.Terminal(['a', 'b c']), /a,b\+c\.csv > table\.csv/);
  assert.match(CODE.JavaScript(['a "b"']), /const columns = \["a \\"b\\""\];/);
});

test('the floor makes the table of a file with the same words as the page', () => {
  assert.equal(readFileSync(new URL('../src/real/table.ts', import.meta.url), 'utf8'), readFileSync(new URL('lib/table.ts', web), 'utf8'));
});

test('in a terminal the columns are as wide as what is in them, and what was not in the text has a star', () => {
  const drawn = grid(['invoice', '\uace0\uac1d'], [['2041', 'Kaya\tStudio'], ['7', '\uac00\ub098'], ['', '\x1b[31mred']], (i, j) => i === 1 && j === 1);
  assert.equal(drawn, '\n  invoice  \uace0\uac1d\n  ───────  ───────────\n  2041     Kaya Studio\n  7        \uac00\ub098 *\n           [31mred\n\n  * not in your text word for word, so look it over\n\n');
  assert.ok(!grid(['a'], [['b']]).includes('*'));
});

test('a note sent as a file comes back as a table or as something for a spreadsheet', async () => {
  const { url, close, floor } = await randomChamber();
  try {
    const note = 'Ann owes 40, Bo owes 12.', put = (path: string, body = note, method = 'PUT') => fetch(`${url}/ask/table${path}`, { method, body });
    for (const method of ['PUT', 'POST']) {
      const back = await put('/who,how+much?test', note, method), said = await back.text();
      assert.equal(back.status, 200, said);
      assert.match(back.headers.get('content-type')!, /^text\/plain/);
      // Random weights write nonsense, but always into the two columns that were asked for.
      assert.ok(/^\n  who +how much\n  ─+  ─+\n/.test(said) || said === 'nothing in this note fits those columns\n', said);
      const sheet = await (await put('/who,how%20much.csv?test', note, method)).text();
      assert.ok(sheet.startsWith('who,how much\r\n') || sheet.startsWith('\uFEFFwho,how much\r\n') || sheet.startsWith('nothing'), sheet);
    }
    const all = await Promise.all([1, 2, 3].map(() => put('/who?test')));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 429], 'two at a time');
    assert.equal((await put('/who?test')).status, 200, 'and there is room again afterwards');
    // Two that leave while they are still in line take no place with them.
    const usual = floor.atOnce;
    floor.atOnce = 0;
    const stop = new AbortController(), left = [1, 2].map(() => fetch(`${url}/ask/table/who?test`, { method: 'PUT', body: note, signal: stop.signal }).catch(() => null));
    while ((floor as unknown as { tables: number }).tables < 2) await new Promise((r) => setTimeout(r, 5));
    stop.abort(); await Promise.all(left);
    for (let i = 0; i < 200 && (floor as unknown as { tables: number }).tables; i++) await new Promise((r) => setTimeout(r, 5));
    floor.atOnce = usual;
    assert.equal((await put('/who?test')).status, 200, 'nor afterwards');
    for (const [path, body, why] of [['', note, /name the columns/], ['/', note, /name the columns/], ['/a,b,c,d,e,f,g', note, /up to 6 columns, and this one has 7/], ['/a', ' \n', /curl -T note.txt/], ['/a', 'x '.repeat(700), /up to 1200 letters, and this one has 1400/], ['/%E0%A4%A', note, /can't be read/]] as const) {
      const no = await put(path, body), said = await no.text();
      assert.deepEqual([no.status, said.endsWith('\n'), said.startsWith('{')], [400, true, false], said);
      assert.match(said, why);
    }
    assert.equal((await fetch(`${url}/ask/table/a`, { headers: { accept: 'text/html' }, redirect: 'manual' })).status, 302, 'somebody who only looks goes to the page');
    // A model that makes a third one up and would go on is left there and then.
    type Join = (job: { out: { event: (name: string, data: unknown) => void } }) => () => void;
    const f = floor as unknown as { join: Join; tables: number }, real_ = f.join;
    let left_ = 0;
    f.join = ({ out }) => { for (const text of ['[{"who":"Ann","how much":"40"},', '{"who":"Bo","how much":"12"},', '{"who":"Bo","how much":"77"}', ',{"who":"', 'Bo"']) setImmediate(() => out.event('token', { text })); return () => { left_++; }; };
    const made = await (await put('/who,how+much?test')).text();
    assert.match(made, /Ann +40\n +Bo +12\n\n?$/); assert.deepEqual([left_, f.tables], [1, 0]);
    f.join = real_;
  } finally {
    await close();
  }
});

test('a row with nothing of its own from the text ends the table, and nobody waits for more of it', async () => {
  const text = 'Monday Ana does 8 hours. Tuesday it is Ben with 6. Wednesday Ana again, 5 hours.', row = (day: string, who: string, hours: string) => JSON.stringify({ day, who, hours });
  const right = [row('Monday', 'Ana', '8'), row('Tuesday', 'Ben', '6'), row('Wednesday', 'Ana', '5')], made = [...right, row('Thursday', 'Ben', '6'), row('Friday', 'Ana', '7')];
  const cells = (said: string, live = false) => tableOf(whole(text, said), live).map((r: { cells: string[] }) => r.cells[0]);
  assert.deepEqual(cells(`[${made.join(',')}]`), ['Monday', 'Tuesday', 'Wednesday']);
  assert.deepEqual(cells(`[${right.join(',')}]`), ['Monday', 'Tuesday', 'Wednesday']);
  // While it is being written nothing is known about it yet. Once the next one begins it is gone, and that one never shows.
  const thursday = `[${made.slice(0, 4).join(',')}`, next = `${thursday},{"day":"Fri`;
  assert.equal(over({ at: 0, text, said: thursday }), false); assert.equal(cells(thursday, true).length, 4);
  assert.equal(over({ at: 0, text, said: next }), true); assert.deepEqual(cells(next, true), ['Monday', 'Tuesday', 'Wednesday']);
  assert.equal(over({ at: 0, text, said: `[${right.join(',')},{"day":"` }), false);
  // One client twice, words put differently next to a place of its own, and a row in other words altogether: all of them stay.
  assert.deepEqual(real('Order 12 for Delta, 300. Order 13 for Delta, 450.', [['12', 'Delta', '300'], ['13', 'Delta', '450']]).length, 2);
  assert.deepEqual(real('blue mugs 14. Bog roll, 30ish, D1', [['blue mugs', '14', ''], ['toilet paper', '30', 'D1'], ['napkins', '9', '']]).length, 3);
  // Stopped there, it still gets asked about what comes after the last row that was true.
  const longer = `${text} Thursday Carl takes 9 hours and Friday is Dora, 4 hours.`, parts = partsOf(longer), asked: string[] = [];
  await askAll(parts, async (p: { text: string; said: string }) => { asked.push(p.text); p.said = asked.length === 1 ? `[${[...right, row('Sunday', 'Ben', '6')].join(',')},{"day":"` : `[${row('Thursday', 'Carl', '9')},${row('Friday', 'Dora', '4')}]`; });
  assert.match(asked[1], /^Thursday Carl/); assert.deepEqual(tableOf(parts).map((r: { cells: string[] }) => r.cells[1]), ['Ana', 'Ben', 'Ana', 'Carl', 'Dora']);
});
