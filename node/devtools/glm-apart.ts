// One GLM answering from several computers that aren't in the same place: src/glm/share.ts holds the seats on each of them, and
// this is the floor. It asks every question twice, a token a trip and then with the model's own guesser ahead, and keeps both with
// the time of every word. Real weights: rented or GitHub's machines only.
//   GLM=4.7-Flash SEED=<words> OF=3 RELAY=https://relay.quorumchamber.com DIR=/data/glm OUT=out QUESTIONS='["…"]' WORDS=60 npx tsx devtools/glm-apart.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type { GlmServer } from '../src/glm/server.ts';
import { openGlm } from '../src/glm/machine.ts';
import { published } from '../src/glm/models.ts';
import { keyOf, meetShares } from '../src/glm/share.ts';
import { AHEAD } from '../src/ahead.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { relayEndpoint } from '../src/relay/relay.ts';
import { take, type Take } from './glm-take.ts';

const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
export type Told = { asked: string; words: string; tokens: number; trips: number; firstMs: number; restMs: number; machines: Record<string, number> };

/** A take in short: what was said, in how many trips, how long the words after the first took, and who answered how many calls. */
export function told(t: Take, trips: number): Told {
  const words = t.said.filter((s) => s.name === 'word'), machines: Record<string, number> = {};
  for (const w of words) for (const [who, seats] of Object.entries(w.data.by as Record<string, number[]>)) machines[who] = (machines[who] ?? 0) + seats.length;
  return { asked: t.asked, words: words.filter((w) => !w.data.stop).map((w) => String(w.data.text)).join(''), tokens: words.length, trips, firstMs: words[0].at, restMs: words.at(-1)!.at - words[0].at, machines };
}

/** The same questions both ways. The answers have to be the same words, or the times mean nothing. */
export async function bothWays(server: GlmServer, url: string, questions: string[], most: number, done: (n: number, way: 'plain' | 'ahead', t: Take, short: Told) => void) {
  for (const [n, q] of questions.entries()) {
    const said: string[] = [];
    for (const way of n % 2 ? (['ahead', 'plain'] as const) : (['plain', 'ahead'] as const)) {
      server.o.ahead = way === 'plain' ? 0 : AHEAD;
      const before = server.served.passes, t = await take(url, q, most), short = told(t, server.served.passes - before);
      said.push(short.words); done(n, way, t, short);
    }
    if (said[0] !== said[1]) throw new Error(`the two answers to "${q}" are not the same`);
  }
}

if (process.argv[1]?.endsWith('glm-apart.ts')) {
  if (process.env.GITHUB_ACTIONS !== 'true' && process.env.REAL_WEIGHTS_HERE !== 'yes') throw new Error('real weights are for rented machines or GitHub');
  const env = (name: string, or?: string) => { const v = process.env[name] ?? or; if (v === undefined) throw new Error(`set ${name}`); return v; };
  const model = published(env('GLM', '4.7-Flash')), seed = env('SEED'), relay = env('RELAY'), dir = env('DIR'), out = env('OUT'), log = (l: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${l}`);
  const read = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(120_000) }); if (!r.ok) throw new Error(`${url} said ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  mkdirSync(out, { recursive: true });
  const prints = await read(env('PRINTS', model.list)), total = prints.length / 32, urls = Array.from({ length: Number(env('OF')) }, (_, k) => relayEndpoint(relay, keyOf(seed, k).publicKey));
  const there = async () => {
    for (let i = 0; ; i++) {
      try { return await meetShares(urls, total); } catch (e) { if (i === 150) throw e; if (i % 6 === 0) log((e as Error).message.slice(0, 200)); await new Promise((r) => setTimeout(r, 10_000)); }
    }
  };
  const words = new Tokenizer(JSON.parse((await read(`${model.repo}/tokenizer.json`)).toString())), base = { dir, prints, root: model.root, shape: model.shape, speech: model.speech, words, source: new Checkpoint(model.repo), passes: 2 as const, threads: availableParallelism(), room: 0, log };
  const met = await there();
  log(`${met.length} machines hold all ${total} seats: ${met.map((m) => m.seats.size).join(', ')}`);
  const far: number[] = [];
  for (const u of urls) { const t: number[] = []; for (let i = 0; i < 9; i++) { const at = performance.now(); await (await fetch(`${u}/healthz`)).arrayBuffer(); t.push(performance.now() - at); } far.push(Math.round(mid(t) * 10) / 10); }
  log(`there and back: ${far.join(', ')} ms`);
  const { server, close } = await openGlm({ ...base, guess: true, atOnce: 1, together: 640, keep: false, shares: { urls, tab: keyOf(seed, 'tab').publicKey, session: keyOf(seed, 'session').secretKey } }), url = await server.listen();
  const all: (Told & { way: string })[] = [];
  await bothWays(server, url, JSON.parse(env('QUESTIONS')) as string[], Number(env('WORDS', '60')), (n, way, t, short) => {
    all.push({ way, ...short }); writeFileSync(join(out, `${n}-${way}.json`), JSON.stringify(t));
    log(`${way}: ${short.tokens} tokens in ${short.trips} trips, first after ${(short.firstMs / 1000).toFixed(1)} s, the rest in ${(short.restMs / 1000).toFixed(1)} s; ${JSON.stringify(short.machines)}\n   ${short.words.replaceAll('\n', ' ')}`);
    writeFileSync(join(out, 'apart.json'), JSON.stringify({ model: model.speech.name, machines: met.map((m) => m.seats.size), farMs: far, served: server.served, all }, null, 1));
  });
  await close(); process.exit(0);
}
