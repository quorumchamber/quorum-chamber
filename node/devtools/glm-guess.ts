// How many words one trip through GLM-5.2 brings back when the model's own guesser goes ahead of it (src/glm/guess.ts).
//
// Reads what an earlier run of glm-word.ts kept of a sentence, the big model's thought at every word, so the 78 layers
// don't have to be walked again: only the guesser's one layer and the output head are. From every word of the sentence it
// guesses on until it is wrong, and then the whole sentence is walked the way a floor would do it. The guesser's experts
// are packed as seats are.
//   npx tsx devtools/glm-guess.ts state.json out.json      AHEAD=6 is the most words it guesses in a row
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Checkpoint, GLM_REPO } from '../src/glm/checkpoint.ts';
import { GLM_FLOOR as s, HEAD_STEP, chances, embed, goOn, rmsNorm, type Mat } from '../src/glm/floor.ts';
import { Guesser, type Step } from '../src/glm/guess.ts';
import { packed } from '../src/glm/packed.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from '../src/glm/runtime.ts';
import { leafHash } from '../src/model/merkle.ts';
import './github-only.ts';

const source = new Checkpoint(process.env.BASE ?? GLM_REPO), shape = { hidden: s.hidden, inter: s.inter }, DIR = process.env.DIR ?? join(tmpdir(), 'guesser'), AHEAD = Number(process.env.AHEAD ?? 6);
type Job = { expert: number; asked: Uint8Array[] };
mkdirSync(DIR, { recursive: true });

if (process.argv[2] === 'seats') {
  let turn: Promise<unknown> = Promise.resolve();
  process.on('message', ({ expert, asked }: Job) => {
    const file = join(DIR, `${expert}`), name = (m: string) => `model.layers.${s.layers}.mlp.experts.${expert}.${m}_proj.weight`;
    const weights = existsSync(file) ? null : Promise.all([source.matrix(name('gate'), s.inter, s.hidden), source.matrix(name('up'), s.inter, s.hidden), source.matrix(name('down'), s.hidden, s.inter)]);
    weights?.catch(() => {});
    turn = turn.then(async () => {
      const w = await weights, bytes = w ? packExpert(...w as [Float32Array, Float32Array, Float32Array], shape) : new Uint8Array(readFileSync(file)), n = (s.layers - s.dense) * s.experts + expert;
      if (w) writeFileSync(file, bytes);
      const held = await GlmRuntime.load({ name: 'guesser', root: leafHash(n, bytes), seats: [n], fetch: async () => ({ bytes, proof: [] }), shape });
      process.send!({ expert, answers: asked.map((x) => held.answer([n], x)!) });
    }).catch((e: Error) => { console.error(e); process.exit(1); });
  });
} else await main(process.argv[2], process.argv[3]);

async function main(stateFile: string, outFile: string) {
  const st = JSON.parse(readFileSync(stateFile, 'utf8')) as { tokens: number[]; next: number; seated: number[][] }, t = st.tokens, began = performance.now(), secs = () => `${Math.round((performance.now() - began) / 1000)} s`;
  if (st.next !== s.layers || st.seated[0].length !== s.hidden) throw new Error('that run did not get to the end of GLM-5.2');
  const crew: ChildProcess[] = Array.from({ length: 2 }, () => fork(fileURLToPath(import.meta.url), ['seats'], { serialization: 'advanced', execArgv: process.execArgv }));
  crew.forEach((c) => c.on('exit', (code) => { if (code) process.exit(1); }));
  const waiting = new Map<number, (a: Uint8Array[]) => void>(), queue: Job[] = [], busy = new Map(crew.map((c) => [c, 0])), used = new Set<number>();
  let calls = 0;
  const give = () => { for (const c of [...crew, ...crew]) if (queue.length && busy.get(c)! < 2) { busy.set(c, busy.get(c)! + 1); c.send(queue.shift()!); } };
  crew.forEach((c) => c.on('message', (r: { expert: number; answers: Uint8Array[] }) => { busy.set(c, busy.get(c)! - 1); waiting.get(r.expert)!(r.answers); give(); }));
  const ask = async (expert: number, shown: Float64Array[]) => {
    used.add(expert); calls += shown.length;
    const got = new Promise<Uint8Array[]>((ok) => waiting.set(expert, ok));
    queue.push({ expert, asked: shown.map(encodeInput) }); give();
    return (await got).map((b) => decodeOutput(b));
  };

  const mats = packed(source), norm = await source.vector('model.norm.weight', s.hidden), guesser = await Guesser.read(source, s, mats), head: Mat[] = [];
  for (let r = 0; r < s.vocab; r += HEAD_STEP) head.push(await mats('lm_head.weight', s.vocab, s.hidden, r, Math.min(s.vocab, r + HEAD_STEP)));
  console.log(`the guesser's own part and the output head are here after ${secs()}`);
  const best = (h: Float64Array) => { const v = new Float64Array(s.vocab); head.forEach((m, i) => v.set(m.times(h), i * HEAD_STEP)); return chances(v, 1)[0]; };
  const thoughts = st.seated.map((x) => rmsNorm(Float64Array.from(x), norm, s.eps)), said = thoughts.map(best), words = await embed(source, t, s);

  // From every word at once: what the guesser says comes after the word that followed it.
  const N = t.length, kept = guesser.room(N + AHEAD), chains = Array.from({ length: N - 1 }, (): { token: number; chance: number }[] => []);
  let now = await guesser.think(chains.map((_, i): Step => ({ thought: thoughts[i], word: words[i + 1], kept })), ask);
  let going = chains.map((c, i) => { c.push(best(now[i])); return { i, thought: now[i], kept: goOn(s, kept, N + AHEAD, undefined, i + 1) }; });
  const right = (i: number, k: number) => i + 1 + k < N && chains[i][k - 1].token === said[i + k].token && chains[i][k - 1].token === t[i + 1 + k];
  console.log(`first guesses after ${secs()}, ${used.size} of its experts`);
  for (let k = 1; k < AHEAD; k++) {
    going = going.filter(({ i }) => right(i, k));
    if (!going.length) break;
    const vectors = await embed(source, going.map(({ i }) => chains[i][k - 1].token), s);
    now = await guesser.think(going.map((g, j): Step => ({ thought: g.thought, word: vectors[j], kept: g.kept })), ask);
    going = going.map((g, j) => { chains[g.i].push(best(now[j])); return { ...g, thought: now[j] }; });
    console.log(`guess ${k + 1} from ${going.length} places after ${secs()}, ${used.size} of its experts`);
  }
  crew.forEach((c) => c.disconnect());

  const ok = chains.map((c, i) => { let k = 0; while (k < c.length && right(i, k + 1)) k++; return k; });
  // A floor's walk: the big model has just said the next word. One trip takes it, and the guesses after it, through the layers.
  const walk = (most: number) => { const trips: number[] = []; for (let p = 1; p < N - 1;) { const n = Math.min(1 + Math.min(ok[p], most), N - 1 - p); trips.push(n); p += n; } return trips; };
  const out = {
    model: 'zai-org/GLM-5.2', tokens: t, ahead: AHEAD, said, chains, right: ok, guesserExperts: used.size, guesserCalls: calls,
    walks: Object.fromEntries(Array.from({ length: AHEAD + 1 }, (_, m) => [m, walk(m)])),
    firstRight: ok.slice(1, N - 2).filter((k) => k > 0).length, places: N - 3, bigModelSaysTheText: said.slice(1, N - 1).filter((w, i) => w.token === t[i + 2]).length, run: process.env.RUN,
  };
  writeFileSync(outFile, JSON.stringify(out));
  console.log(`right the first time at ${out.firstRight} of ${out.places} places; the big model itself says the text at ${out.bigModelSaysTheText} of ${N - 2}`);
  for (const [m, trips] of Object.entries(out.walks)) console.log(`up to ${m} ahead: ${N - 2} words in ${trips.length} trips (${trips.join(' ')}), ${((N - 2) / trips.length).toFixed(2)} a trip, ${(trips.length * 75 / (N - 2)).toFixed(1)} rounds of the table a word`);
}
