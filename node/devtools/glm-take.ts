// Asks a GLM server one question, shows the words as they come and keeps everything it said with the time it was said, so
// an answer can be replayed exactly: which seats every word called and which machine answered each of them.
//   npx tsx devtools/glm-take.ts <server> <file.json> "<question>" [most words]
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Said = { at: number; name: string; data: Record<string, unknown> };
export type Take = { asked: string; on: string; status: unknown; said: Said[] };

export async function take(server: string, ask: string, most?: number, hear: (s: Said) => void = () => {}): Promise<Take> {
  const at = server.replace(/\/$/, ''), status: unknown = await (await fetch(`${at}/v1/status`)).json(), on = new Date().toISOString(), began = performance.now();
  const r = await fetch(`${at}/v1/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: ask, maxTokens: most }) });
  if (!r.ok || !r.body) throw new Error(`the server said ${r.status}: ${await r.text()}`);
  const said: Said[] = [];
  let left = '';
  for await (const part of r.body.pipeThrough(new TextDecoderStream())) {
    const blocks = (left + part).split('\n\n');
    left = blocks.pop() ?? '';
    for (const b of blocks) {
      const name = /^event: (.+)$/m.exec(b)?.[1], data = /^data: (.+)$/m.exec(b)?.[1];
      if (!name || !data) continue;
      const s: Said = { at: Math.round(performance.now() - began), name, data: JSON.parse(data) };
      said.push(s); hear(s);
    }
  }
  if (said.at(-1)?.name !== 'done') throw new Error(`the answer stopped after ${said.length} lines, at "${said.at(-1)?.name ?? 'nothing'}"`);
  return { asked: ask, on, status, said };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [server, file, ask, most] = process.argv.slice(2);
  if (!server || !file || !ask) { console.error('usage: glm-take.ts <server> <file.json> "<question>" [most words]'); process.exit(2); }
  console.log(`\n> ${ask}\n`);
  const t = await take(server, ask, most ? Number(most) : undefined, ({ name, data }) => { if (name === 'word' && !data.stop && !data.thinking) process.stdout.write(String(data.text)); });
  writeFileSync(file, JSON.stringify(t));
  const words = t.said.filter((s) => s.name === 'word'), calls = words.flatMap((w) => w.data.calls as { seats: number[] }[]).reduce((n, c) => n + c.seats.length, 0), first = words[0]?.at ?? 0, last = words.at(-1)?.at ?? 0;
  console.log(`\n\n${words.length} words, first after ${(first / 1000).toFixed(1)} s, then ${words.length > 1 ? ((last - first) / 1000 / (words.length - 1)).toFixed(2) : '-'} s each; ${calls.toLocaleString('en-US')} calls to seats; kept in ${file}`);
}
