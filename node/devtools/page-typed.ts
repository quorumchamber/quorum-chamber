// A question about a long page: is the answer as good when the page's passages were looked out word by word while it was typed as
// when they were looked out once for the whole question? The pages are Wikipedia articles, the questions those of lookup.ts.
//   npx tsx devtools/page-typed.ts find <wiki cache.json>                              how many pages hold the answer, and how much is read
//   npx tsx devtools/page-typed.ts https://quorumchamber.com/v1 <wiki cache.json> <out.json> [at once] [every nth, or a file whose questions to ask]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { along, carrying, front, given, isLong, NOTHING, read, typeOn, type Grabbed } from '../../web/src/lib/grab.ts';
import { reading } from '../../web/src/lib/lookup.ts';

const [mode, cache, out, together = '2', nth = '1'] = process.argv.slice(2);
const src = readFileSync(new URL('./lookup.ts', import.meta.url), 'utf8');
const QS = [...src.matchAll(/^\s*\['((?:[^'\\]|\\.)*)', (\/.*\/i?)\],/gm)].map((m): [string, RegExp] => { const r = /^\/(.*)\/(i?)$/.exec(m[2])!; return [m[1].replace(/\\'/g, "'"), new RegExp(r[1], r[2])]; });
const wiki = JSON.parse(readFileSync(cache, 'utf8')) as Record<string, unknown>, get = async (url: string) => { if (!(url in wiki)) throw new Error('not kept'); return wiki[url]; };

type Try = { q: string; right: RegExp; page: Grabbed; plain: string; typed: string };
const tries: Try[] = [];
for (const [q, right] of QS) {
  for (const a of await reading(q, undefined, get).catch(() => [])) {
    const page = read(carrying(a.title, 'en.wikipedia.org', a.text));
    if (!page || !isLong(page)) continue;
    const plain = given(page, q, '')!;
    if (plain.keep || !right.test(plain.text)) continue;
    let t = NOTHING;
    for (let i = 1; i <= q.length; i++) if (q[i] === ' ' || i === q.length) t = typeOn(page, t, q.slice(0, i + 1), i === q.length);
    tries.push({ q, right, page, plain: front(plain), typed: front(along(page, t, '')!) });
    break;
  }
}
const mean = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) / ns.length);
console.log(`${tries.length} of ${QS.length} questions have a long page with the answer in its passages; letters read: ${mean(tries.map((t) => t.plain.length))} at once, ${mean(tries.map((t) => t.typed.length))} word by word, which holds the answer ${tries.filter((t) => t.right.test(t.typed)).length} times`);
if (mode === 'find') process.exit();

const ask = async (content: string) => {
  const r = await fetch(`${mode}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'quorum-check' }, body: JSON.stringify({ messages: [{ role: 'user', content }], temperature: 0, max_tokens: 120 }) });
  if (!r.ok) throw new Error(`${r.status}`);
  return ((await r.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content;
};
const said: Record<string, { plain: string; typed: string; right: [boolean, boolean] }> = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
const these = Number(nth) ? null : new Set(Object.keys(JSON.parse(readFileSync(nth, 'utf8'))));
const line = tries.filter((t, i) => (these ? these.has(t.q) : i % Number(nth) === 0) && !said[t.q]?.typed);
await Promise.all(Array.from({ length: Number(together) }, async () => {
  for (let t = line.shift(); t; t = line.shift()) {
    try {
      const plain = said[t.q]?.plain ?? await ask(t.plain + t.q), typed = t.typed === t.plain ? plain : await ask(t.typed + t.q);
      said[t.q] = { plain, typed, right: [t.right.test(plain), t.right.test(typed)] };
      writeFileSync(out, JSON.stringify(said, null, 1));
    } catch (e) { console.log('left out:', t.q, (e as Error).message); await new Promise((go) => setTimeout(go, 3000)); }
  }
}));
const all = Object.entries(said);
console.log(`${all.length} asked: right ${all.filter(([, s]) => s.right[0]).length} at once, ${all.filter(([, s]) => s.right[1]).length} word by word`);
for (const [q, s] of all) if (s.right[0] !== s.right[1]) console.log(`${s.right[0] ? 'lost ' : 'won  '} ${q}\n   at once: ${s.plain.slice(0, 160).replace(/\n/g, ' ')}\n   word by word: ${s.typed.slice(0, 160).replace(/\n/g, ' ')}`);
