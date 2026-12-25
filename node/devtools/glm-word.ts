// GLM-5.2's next word for a sentence, with every expert it calls answered by a Quorum seat. MODEL=5.4 asks GLM-5.4, which
// walks its middle layers twice, and MODEL=4.7-Flash the small one. Neither has its seats' fingerprints in docs/glm.
//
// The model is 1.5 TB, so it is read a layer at a time from the published files and let go again. The floor (src/glm/floor.ts)
// does the attention and the gates. Each expert the gates call is packed the way a holder's machine packs it, checked against
// its fingerprint in docs/glm, sat in the real seat runtime, and asked with the bytes that would cross the network. The
// original, unpacked experts answer the same sentence next to it, so the two next words can be compared.
//   npx tsx devtools/glm-word.ts prompt.json state.json out.json      (state.json is written after every layer; run again to go on;
//                                                                      STOP=9 stops before layer 9, MINUTES=150 after so long)
// prompt.json is {"text": "...", "tokens": [...]}. .github/workflows/glm-word.yml runs it: about an hour on a free server for ten words.
// KEEP=<folder> keeps what every token sent its experts, layer by layer, and the SHA-256 of what each of them answered.
// `page` in the result is what it would have said after each word of the sentence, next to the word that was there.
import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Checkpoint, FLASH_REPO, GLM54_REPO, GLM_REPO } from '../src/glm/checkpoint.ts';
import { FLASH_FLOOR, FloorLayer, GLM54_FLOOR, GLM_FLOOR, LapGate, chances, embed, nextToken, reading, way, type FloorShape, type Picks } from '../src/glm/floor.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput, vectorBytes } from '../src/glm/runtime.ts';
import { cosine, original } from '../src/glm/trial.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
if (!process.env.BASE) await import('./github-only.ts');

const MODELS = { '5.2': [GLM_REPO, GLM_FLOOR], '5.4': [GLM54_REPO, GLM54_FLOOR], '4.7-Flash': [FLASH_REPO, FLASH_FLOOR] } as const;
const MODEL = (process.env.MODEL || '5.2') as keyof typeof MODELS, NEWER = MODEL !== '5.2', NAME = `GLM-${MODEL}`, [REPO, FLOOR] = MODELS[MODEL];
const s: FloorShape = process.env.SHAPE ? JSON.parse(readFileSync(process.env.SHAPE, 'utf8')).shape : FLOOR;
const source = new Checkpoint(process.env.BASE ?? REPO), shape = { hidden: s.hidden, inter: s.inter };
const LOOSE = process.env.LOOSE === '1', CHILDREN = Number(process.env.CHILDREN ?? 2), AHEAD = 2;
type Job = { layer: number; expert: number; asked: Uint8Array[]; shown: Float64Array[] };
type Done = { expert: number; answers: Uint8Array[]; full: Float64Array[]; ms: number; checked: boolean };

function record(layer: number) {
  const f = new URL(`../../docs/glm/layer-${layer}.json`, import.meta.url);
  return !NEWER && existsSync(f) ? merkleTree((JSON.parse(readFileSync(f, 'utf8')).leaves as string[]).map((l) => Buffer.from(l, 'hex'))) : null;
}

/** One expert: read, packed, checked, seated, asked. */
async function seat(j: Job, weights: Promise<Float32Array[]>, tree: ReturnType<typeof record>): Promise<Done> {
  const [g, u, d] = await weights, n = (j.layer - s.dense) * s.experts + j.expert, bytes = packExpert(g, u, d, shape);
  if (!tree && !LOOSE && !NEWER) throw new Error(`layer ${j.layer} has no fingerprints in docs/glm yet`);
  const held = await GlmRuntime.load({ name: NAME, root: tree?.root ?? leafHash(n, bytes), seats: [n], fetch: async () => ({ bytes, proof: tree?.proof(j.expert) ?? [] }), shape });
  const t0 = performance.now(), answers = j.asked.map((x) => held.answer([n], x)!), ms = performance.now() - t0;
  return { expert: j.expert, answers, full: j.shown.map((x) => original({ g, u, d }, x, shape)), ms, checked: !!tree };
}

if (process.argv[2] === 'seats') {
  let turn: Promise<unknown> = Promise.resolve(), tree: { layer: number; t: ReturnType<typeof record> } | null = null;
  process.on('message', (j: Job) => {
    if (tree?.layer !== j.layer) tree = { layer: j.layer, t: record(j.layer) };
    const name = (m: string) => `model.layers.${j.layer}.mlp.experts.${j.expert}.${m}_proj.weight`, t = tree.t;
    const weights = Promise.all([source.matrix(name('gate'), s.inter, s.hidden), source.matrix(name('up'), s.inter, s.hidden), source.matrix(name('down'), s.hidden, s.inter)]);
    weights.catch(() => {});
    turn = turn.then(() => seat(j, weights, t)).then((r) => process.send!(r), (e: Error) => { console.error(e.message); process.exit(1); });
  });
} else await main(process.argv.slice(2));

async function main([promptFile, stateFile, outFile]: string[]) {
  const prompt = JSON.parse(readFileSync(promptFile, 'utf8')) as { text: string; tokens: number[] }, began = performance.now();
  type Row = { layer: number; lap?: number; seats: number; calls: number; same: number; match: number; picks: [number, number][][] };
  type State = { tokens: number[]; next: number; seated: number[][]; full: number[][]; rows: Row[]; seatMs: number; checked: number };
  const wide = (v: number[][]) => v.map((x) => Float64Array.from(x)), start = await embed(source, prompt.tokens, s);
  let st: State = { tokens: prompt.tokens, next: 0, seated: start.map((x) => [...x]), full: start.map((x) => [...x]), rows: [], seatMs: 0, checked: 0 };
  if (existsSync(stateFile)) { st = JSON.parse(readFileSync(stateFile, 'utf8')); if (`${st.tokens}` !== `${prompt.tokens}`) throw new Error('that state belongs to another sentence'); console.log(`going on from layer ${st.next}`); }
  const crew: ChildProcess[] = Array.from({ length: CHILDREN }, () => fork(fileURLToPath(import.meta.url), ['seats'], { serialization: 'advanced', execArgv: process.execArgv }));
  crew.forEach((c) => c.on('exit', (code) => { if (code) process.exit(1); }));

  let seated: Float64Array[] = wide(st.seated), full: Float64Array[] = wide(st.full);
  const stops = way(s), stop = Math.min(stops.length, Number(process.env.STOP || stops.length)), gates = await Promise.all(Array.from({ length: s.loop?.laps ?? 0 }, (_, lap) => LapGate.read(source, lap, s)));
  if (s.loop && st.next > s.loop.before) throw new Error('what the first lap kept is gone, so this has to start again');
  const kept = () => stops.map(() => reading(s, prompt.tokens.length)), byA = kept(), byB = kept();
  let coming = st.next < stop ? FloorLayer.read(source, stops[st.next].layer, s) : null, cameA = seated, cameB = full;
  const most = Number(process.env.MINUTES || Infinity) * 60_000;
  for (let i = st.next; i < stop && performance.now() - began < most; i++) {
    const layer = (await coming)!, { layer: l, first, opens, closes } = stops[i], lap = first === undefined ? undefined : 2;
    if (i + 1 < stop) { coming = FloorLayer.read(source, stops[i + 1].layer, s); coming.catch(() => {}); }
    if (opens) { cameA = seated; cameB = full; }
    const a = layer.attend(seated, byA[i], first === undefined ? undefined : byA[first]).map((x) => ({ x, ...layer.route(x) })), b = layer.attend(full, byB[i], first === undefined ? undefined : byB[first]).map((x) => ({ x, ...layer.route(x) }));
    const wanted = [...new Set([...a, ...b].flatMap((t) => [...(t.picks?.keys() ?? [])]))].sort((p, q) => p - q);
    const callers = (v: { picks: Picks | null }[], e: number) => v.flatMap((t, i) => (t.picks?.has(e) ? [i] : []));
    const answered = a.map((): Record<number, string> => ({}));
    const fromSeats = a.map(() => new Map<number, Float64Array>()), fromFull = b.map(() => new Map<number, Float64Array>());
    const queue = wanted.map((e): Job => ({ layer: l, expert: e, asked: callers(a, e).map((i) => encodeInput(a[i].shown)), shown: callers(b, e).map((i) => b[i].shown) }));
    await new Promise<void>((ok) => {
      let left = queue.length;
      if (!left) return ok();
      const give = (c: ChildProcess) => { const j = queue.shift(); if (j) c.send(j); };
      crew.forEach((c) => { c.removeAllListeners('message'); c.on('message', (r: Done) => {
        callers(a, r.expert).forEach((i, k) => { if (r.answers[k].length !== vectorBytes(s.hidden)) throw new Error('short answer'); answered[i][r.expert] = createHash('sha256').update(r.answers[k]).digest('hex'); fromSeats[i].set(r.expert, decodeOutput(r.answers[k], s.hidden)); });
        callers(b, r.expert).forEach((i, k) => fromFull[i].set(r.expert, r.full[k]));
        st.seatMs += r.ms; st.checked += Number(r.checked);
        if (--left) give(c); else ok();
      }); for (let i = 0; i < AHEAD; i++) give(c); });
    });
    if (process.env.KEEP && wanted.length) {
      mkdirSync(process.env.KEEP, { recursive: true });
      const name = `${process.env.KEEP}/${l}${lap ? `-${lap}` : ''}`;
      writeFileSync(`${name}.bin`, Buffer.concat(a.map((t) => encodeInput(t.shown))));
      writeFileSync(`${name}.json`, JSON.stringify(answered));
    }
    seated = a.map((t, i) => layer.finish(t.x, t.shown, t.picks, fromSeats[i])); full = b.map((t, i) => layer.finish(t.x, t.shown, t.picks, fromFull[i]));
    if (closes !== undefined) { seated = seated.map((x, t) => gates[closes].close(cameA[t], x)); full = full.map((x, t) => gates[closes].close(cameB[t], x)); }
    const calls = a.reduce((n, t) => n + (t.picks?.size ?? 0), 0), same = a.reduce((n, t, i) => n + [...(t.picks?.keys() ?? [])].filter((e) => b[i].picks!.has(e)).length, 0), match = cosine(full.at(-1)!, seated.at(-1)!);
    st = { ...st, next: i + 1, seated: seated.map((x) => [...x]), full: full.map((x) => [...x]), rows: [...st.rows, { layer: l, lap, seats: new Set(a.flatMap((t) => [...(t.picks?.keys() ?? [])])).size, calls, same, match: +match.toFixed(5), picks: a.map((t) => [...(t.picks ?? [])].map(([e, share]): [number, number] => [e, +share.toFixed(4)])) }] };
    writeFileSync(`${stateFile}.new`, JSON.stringify(st)); renameSync(`${stateFile}.new`, stateFile);
    console.log(`layer ${l}${lap ? ' again' : ''}: ${wanted.length} experts, ${calls} seat calls, ${same} of them also the original's pick, last token ${match.toFixed(4)}, ${Math.round((performance.now() - began) / 1000)} s`);
  }
  crew.forEach((c) => c.disconnect());
  if (st.next < stops.length) return console.log(`stopped before layer ${stops[st.next].layer}, as asked`);
  const T = prompt.tokens.length, said = await nextToken(source, [...seated, ...full], s), byseats = said[T - 1], byfull = said[2 * T - 1];
  // One reading guesses after every word of the sentence, so the words that follow say how well it reads.
  const at = (v: Float64Array, token: number) => { const top = v.reduce((a, b) => Math.max(a, b), -Infinity); return { chance: Math.exp(v[token] - top) / v.reduce((a, x) => a + Math.exp(x - top), 0), rank: v.reduce((k, x) => k + (x > v[token] ? 1 : 0), 1) }; };
  const guess = (v: Float64Array, token: number) => ({ next: chances(v, 3), real: at(v, token) });
  const page = prompt.tokens.slice(1, -1).map((_, i) => ({ token: prompt.tokens[i + 2], seats: guess(said[i + 1], prompt.tokens[i + 2]), original: guess(said[T + i + 1], prompt.tokens[i + 2]) }));
  const rows = st.rows.filter((r) => r.calls), sum = (k: 'calls' | 'same') => rows.reduce((n, r) => n + r[k], 0), distinct = new Set(rows.flatMap((r) => r.picks.flat().map(([e]) => (r.layer - s.dense) * s.experts + e))).size;
  const out = { model: process.env.SHAPE ? 'small test model' : `zai-org/${NAME}`, text: prompt.text, tokens: prompt.tokens, seats: { next: chances(byseats) }, original: { next: chances(byfull) }, distinctSeats: distinct, seatCalls: sum('calls'), samePicks: sum('same'), checked: st.checked, seatMsPerCall: +(st.seatMs / sum('calls')).toFixed(2), logitCosine: +cosine(byfull, byseats).toFixed(5), page, run: process.env.RUN ?? null, layers: st.rows };
  writeFileSync(outFile, JSON.stringify(out));
  console.log(JSON.stringify({ ...out, layers: undefined, page: undefined }, null, 1));
}
