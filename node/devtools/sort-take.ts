// Puts one of the lists of /sort/ into kinds on the live floor, and keeps the first one for the page:  npx tsx devtools/sort-take.ts [which] [out]
import { writeFileSync } from 'node:fs';
import { hear } from '../../web/src/lib/floor.ts';
import { sortAll, TRIES, type Said } from '../../web/src/lib/sort.ts';

const which = Number(process.argv[2] ?? 0), { name, kinds, lines } = TRIES[which], got: Said[] = [], out = process.argv[3] ?? (which ? null : new URL('../../web/src/data/sort.json', import.meta.url).pathname);
let ms = 0;
await sortAll(lines, [...kinds], async (body, on) => {
  const res = await fetch('https://quorum-floor.onrender.com/v1/sort', { method: 'POST', body: JSON.stringify({ ...body, test: true }) });
  if (!res.ok) throw new Error(await res.text());
  await hear(res.body!, { ...on, done: (d: { ms: number }) => { ms += d.ms; on.done(); } });
}, (i, s) => { got[i] = s; }, () => {});
got.forEach((s, i) => console.log(`${kinds[s.kind].padEnd(12)} ${s.sure.toFixed(3)}  ${lines[i]}`));
console.log(name, ms, 'ms');
if (out) writeFileSync(out, `${JSON.stringify({ day: new Date().toISOString().slice(0, 10), ms, said: got.map((s) => [s.kind, s.sure]) })}\n`);
