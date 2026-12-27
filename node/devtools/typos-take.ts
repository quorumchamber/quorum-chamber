// Asks the live demo to find the typos of the page's first text and keeps what came: web/src/data/typos.json.
//   npx tsx devtools/typos-take.ts [which text]
import { writeFileSync } from 'node:fs';
import { readAll, sentencesOf, TRIES, type Fix } from '../../web/src/lib/typos.ts';

const which = Number(process.argv[2] ?? 0), { name, text } = TRIES[which], got: [string, Fix[]][] = [], some = sentencesOf(text).map((s) => s.text);
const ask = async (body: string, on: Record<string, (d: never) => void>) => {
  const r = await fetch('https://quorum-floor.onrender.com/v1/typos', { method: 'POST', body: JSON.stringify({ text: body, test: true }) });
  for (const e of (await r.text()).split('\n\n')) { const m = /event: (\w+)\ndata: (.*)$/s.exec(e); if (m) on[m[1]]?.(JSON.parse(m[2]) as never); }
};
await readAll(some, ask as never, () => {});
const t0 = performance.now();
await readAll(some, ask as never, (s, fixes) => got.push([s, fixes]));
const ms = Math.round(performance.now() - t0), said = some.map((s) => got.find(([t]) => t === s)![1].map(({ from, to, now, sure }) => ({ from, to, now, sure })));
console.log(name, ms, 'ms', said.flat().map((f) => f.now).join(', '));
if (!which) writeFileSync(new URL('../../web/src/data/typos.json', import.meta.url), `${JSON.stringify({ ms, said })}\n`);
