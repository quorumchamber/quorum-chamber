// GLM-5.2's next word for a sentence, with every expert it calls answered by a Quorum seat.
//
// The model is 1.5 TB, so it is read a layer at a time from the published files and let go again. The floor (src/glm/floor.ts)
// does the attention and the gates. Each expert the gates call is packed the way a holder's machine packs it, checked against
// its fingerprint in docs/glm, sat in the real seat runtime, and asked with the bytes that would cross the network. The
// original, unpacked experts answer the same sentence next to it, so the two next words can be compared.
//   npx tsx devtools/glm-word.ts prompt.json state.json out.json      (state.json is written after every layer; run again to go on;
//                                                                      STOP=9 stops before layer 9)
// prompt.json is {"text": "...", "tokens": [...]}. .github/workflows/glm-word.yml runs it: about an hour and a half on a free server.
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Checkpoint, GLM_REPO } from '../src/glm/checkpoint.ts';
import { FloorLayer, GLM_FLOOR, chances, embed, nextToken, type FloorShape, type Picks } from '../src/glm/floor.ts';
import { packExpert } from '../src/glm/q4.ts';
import { GlmRuntime, decodeOutput, encodeInput, vectorBytes } from '../src/glm/runtime.ts';
import { cosine, original } from '../src/glm/trial.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';

const s: FloorShape = process.env.SHAPE ? JSON.parse(readFileSync(process.env.SHAPE, 'utf8')).shape : GLM_FLOOR;
const source = new Checkpoint(process.env.BASE ?? GLM_REPO), shape = { hidden: s.hidden, inter: s.inter };
const LOOSE = process.env.LOOSE === '1', CHILDREN = Number(process.env.CHILDREN ?? 2), AHEAD = 2;
type Job = { layer: number; expert: number; asked: Uint8Array[]; shown: Float64Array[] };
type Done = { expert: number; answers: Uint8Array[]; full: Float64Array[]; ms: number; checked: boolean };

function record(layer: number) {
  const f = new URL(`../../docs/glm/layer-${layer}.json`, import.meta.url);
  return existsSync(f) ? merkleTree((JSON.parse(readFileSync(f, 'utf8')).leaves as string[]).map((l) => Buffer.from(l, 'hex'))) : null;
}

/** One expert: read, packed, checked, seated, asked. */
async function seat(j: Job, weights: Promise<Float32Array[]>, tree: ReturnType<typeof record>): Promise<Done> {
  const [g, u, d] = await weights, n = (j.layer - s.dense) * s.experts + j.expert, bytes = packExpert(g, u, d, shape);
  if (!tree && !LOOSE) throw new Error(`layer ${j.layer} has no fingerprints in docs/glm yet`);
  const held = await GlmRuntime.load({ name: 'GLM-5.2', root: tree?.root ?? leafHash(n, bytes), seats: [n], fetch: async () => ({ bytes, proof: tree?.proof(j.expert) ?? [] }), shape });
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
  type Row = { layer: number; seats: number; calls: number; same: number; match: number; picks: [number, number][][] };
  type State = { tokens: number[]; next: number; seated: number[][]; full: number[][]; rows: Row[]; seatMs: number; checked: number };
  const wide = (v: number[][]) => v.map((x) => Float64Array.from(x)), start = await embed(source, prompt.tokens, s);
  let st: State = { tokens: prompt.tokens, next: 0, seated: start.map((x) => [...x]), full: start.map((x) => [...x]), rows: [], seatMs: 0, checked: 0 };
  if (existsSync(stateFile)) { st = JSON.parse(readFileSync(stateFile, 'utf8')); if (`${st.tokens}` !== `${prompt.tokens}`) throw new Error('that state belongs to another sentence'); console.log(`going on from layer ${st.next}`); }
  const crew: ChildProcess[] = Array.from({ length: CHILDREN }, () => fork(fileURLToPath(import.meta.url), ['seats'], { serialization: 'advanced', execArgv: process.execArgv }));
  crew.forEach((c) => c.on('exit', (code) => { if (code) process.exit(1); }));

  let seated: Float64Array[] = wide(st.seated), full: Float64Array[] = wide(st.full);
  const stop = Math.min(s.layers, Number(process.env.STOP || s.layers));
  let coming = st.next < stop ? FloorLayer.read(source, st.next, s) : null;
  for (let l = st.next; l < stop; l++) {
    const layer = (await coming)!;
    if (l + 1 < stop) { coming = FloorLayer.read(source, l + 1, s); coming.catch(() => {}); }
    const a = layer.attend(seated).map((x) => ({ x, ...layer.route(x) })), b = layer.attend(full).map((x) => ({ x, ...layer.route(x) }));
    const wanted = [...new Set([...a, ...b].flatMap((t) => [...(t.picks?.keys() ?? [])]))].sort((p, q) => p - q);
    const callers = (v: { picks: Picks | null }[], e: number) => v.flatMap((t, i) => (t.picks?.has(e) ? [i] : []));
    const fromSeats = a.map(() => new Map<number, Float64Array>()), fromFull = b.map(() => new Map<number, Float64Array>());
    const queue = wanted.map((e): Job => ({ layer: l, expert: e, asked: callers(a, e).map((i) => encodeInput(a[i].shown)), shown: callers(b, e).map((i) => b[i].shown) }));
    await new Promise<void>((ok) => {
      let left = queue.length;
      if (!left) return ok();
      const give = (c: ChildProcess) => { const j = queue.shift(); if (j) c.send(j); };
      crew.forEach((c) => { c.removeAllListeners('message'); c.on('message', (r: Done) => {
        callers(a, r.expert).forEach((i, k) => { if (r.answers[k].length !== vectorBytes(s.hidden)) throw new Error('short answer'); fromSeats[i].set(r.expert, decodeOutput(r.answers[k], s.hidden)); });
        callers(b, r.expert).forEach((i, k) => fromFull[i].set(r.expert, r.full[k]));
        st.seatMs += r.ms; st.checked += Number(r.checked);
        if (--left) give(c); else ok();
      }); for (let i = 0; i < AHEAD; i++) give(c); });
    });
    seated = a.map((t, i) => layer.finish(t.x, t.shown, t.picks, fromSeats[i])); full = b.map((t, i) => layer.finish(t.x, t.shown, t.picks, fromFull[i]));
    const calls = a.reduce((n, t) => n + (t.picks?.size ?? 0), 0), same = a.reduce((n, t, i) => n + [...(t.picks?.keys() ?? [])].filter((e) => b[i].picks!.has(e)).length, 0), match = cosine(full.at(-1)!, seated.at(-1)!);
    st = { ...st, next: l + 1, seated: seated.map((x) => [...x]), full: full.map((x) => [...x]), rows: [...st.rows, { layer: l, seats: new Set(a.flatMap((t) => [...(t.picks?.keys() ?? [])])).size, calls, same, match: +match.toFixed(5), picks: a.map((t) => [...(t.picks ?? [])].map(([e, share]): [number, number] => [e, +share.toFixed(4)])) }] };
    writeFileSync(`${stateFile}.new`, JSON.stringify(st)); renameSync(`${stateFile}.new`, stateFile);
    console.log(`layer ${l}: ${wanted.length} experts, ${calls} seat calls, ${same} of them also the original's pick, last token ${match.toFixed(4)}, ${Math.round((performance.now() - began) / 1000)} s`);
  }
  crew.forEach((c) => c.disconnect());
  if (stop < s.layers) return console.log(`stopped before layer ${stop}, as asked`);
  const [byseats, byfull] = await nextToken(source, [seated.at(-1)!, full.at(-1)!], s), rows = st.rows.filter((r) => r.calls), sum = (k: 'seats' | 'calls' | 'same') => rows.reduce((n, r) => n + r[k], 0);
  const out = { model: process.env.SHAPE ? 'small test model' : 'zai-org/GLM-5.2', text: prompt.text, tokens: prompt.tokens, seats: { next: chances(byseats) }, original: { next: chances(byfull) }, distinctSeats: sum('seats'), seatCalls: sum('calls'), samePicks: sum('same'), checked: st.checked, seatMsPerCall: +(st.seatMs / sum('calls')).toFixed(2), logitCosine: +cosine(byfull, byseats).toFixed(5), run: process.env.RUN ?? null, layers: st.rows };
  writeFileSync(outFile, JSON.stringify(out));
  console.log(JSON.stringify({ ...out, layers: undefined }, null, 1));
}
