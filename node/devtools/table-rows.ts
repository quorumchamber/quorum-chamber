// How many rows the live demo makes of 40 notes of ours, next to how many things are in them: rows it made up, rows it left out.
//   npx tsx devtools/table-rows.ts [said.json]     asks (about a minute and a half) and keeps what it said
//   npx tsx devtools/table-rows.ts said.json again    reads the rows out of a file from before, for a change in table.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const web = new URL('../../web/src/lib/', import.meta.url);
const { chat } = await import(new URL('floor.ts', web).href), { askAll, askOf, partsOf, tableOf } = await import(new URL('table.ts', web).href);
type Part = { text: string; said: string; rest?: true };
type Note = { name: string; columns: string[]; text: string; rows?: string[][]; n: number; parts?: Part[] };

const [, , file, again] = process.argv, from = (f: string) => JSON.parse(readFileSync(new URL(`../test/fixtures/${f}.json`, import.meta.url), 'utf8')) as Note[];
const notes: Note[] = file && again && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [...from('notes').map((n) => ({ ...n, n: n.rows!.length })), ...from('short-notes')];
let next = 0;
if (!again) await Promise.all([0, 1, 2].map(async () => {
  for (let i = next++; i < notes.length; i = next++) {
    const n = notes[i], parts: Part[] = (n.parts = partsOf(n.text));
    await askAll(parts, (p: Part) => chat({ ...askOf(p.text.trim(), n.columns, p.rest), test: true }, { token: (t: { text: string }) => { p.said += t.text; }, done: () => {}, error: (e: { message: string }) => { throw new Error(e.message); } }));
  }
}));
if (file && !again) writeFileSync(file, JSON.stringify(notes));
let more = 0, fewer = 0;
for (const n of notes) {
  const rows: { cells: string[]; cuts: unknown[] }[] = tableOf(n.parts!);
  if (rows.length > n.n) more++; else if (rows.length < n.n) fewer++; else continue;
  console.log(`\n${n.name}: ${rows.length} rows for ${n.n} things`);
  for (const r of rows) console.log(`  ${r.cells.map((c, i) => (r.cuts[i] ? c : `~${c}~`)).join(' | ')}`);
}
console.log(`\n${notes.length} notes: ${more} with a row too many, ${fewer} with one too few`);
