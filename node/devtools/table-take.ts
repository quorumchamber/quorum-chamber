// Asks the live demo for the first example of /table/ and keeps what it said, token by token, for the page to open with.
// Usage: npx tsx devtools/table-take.ts [which example, 0 on] [out.json]
import { writeFileSync } from 'node:fs';
const { chat } = await import(new URL('../../web/src/lib/floor.ts', import.meta.url).href), { askOf, tableOf, TRIES } = await import(new URL('../../web/src/lib/table.ts', import.meta.url).href);

const which = Number(process.argv[2] ?? 0), { text, columns, name } = TRIES[which], tokens: [text: string, how: number][] = [];
let done: { ms: number; passes: number; given: number; tokens: number; fingerprint: string } | undefined;
await chat(askOf(text, columns), {
  // 0: the form says it. 1: the model was asked, in a trip of its own to the seats. 2: read ahead in the text and right.
  token: (t: { text: string; given?: true; pass?: [number, number] }) => { if (t.text) tokens.push([t.text, t.given ? 0 : t.pass?.[0] ? 2 : 1]); },
  done: (d: typeof done) => { done = d; },
  error: (e: { message: string }) => { throw new Error(e.message); },
});
const said = tokens.map((t) => t[0]).join('');
for (const { cells, cuts } of tableOf([{ at: 0, text, said }])) console.log(cells.map((c: string, i: number) => (cuts[i] ? c : `~${c}~`)).join(' | '));
console.log(`${name}: ${done!.ms} ms, ${done!.passes} trips, ${tokens.length} tokens, ${done!.given} given`);
writeFileSync(process.argv[3] ?? new URL('../../web/src/data/table.json', import.meta.url), `${JSON.stringify({ day: new Date().toISOString().slice(0, 10), ms: done!.ms, trips: done!.passes, tokens })}\n`);
