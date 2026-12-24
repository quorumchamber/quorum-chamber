// One whole expert layer of GLM-5.2, 256 seats: packed, hashed, routed by the model's own gate and compared with the original.
//
// The work splits by expert, so several processes share a layer and `merge` puts the pieces together:
//   npx tsx devtools/glm-layer.ts part 3 0 64 out/a.json     (experts 0-63 of layer 3)
//   npx tsx devtools/glm-layer.ts merge out/*.json       (OUT=layer-3.json also writes the record kept in docs/glm)
import './github-only.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { Checkpoint, FIRST, PER } from '../src/glm/checkpoint.ts';
import { cosine, expertWeights, original as answerOf, randomInputs, relative, times } from '../src/glm/trial.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { quantBatch } from '../src/real/arena.ts';
import { GLM_EXPERT, SeatMemory, answer, packExpert, seatBytes, seatExpert } from '../src/glm/q4.ts';

const INPUTS = 64, CALLED = 8, SCALE = 2.5; // num_experts_per_tok and routed_scaling_factor in the model's config
const { hidden } = GLM_EXPERT, source = new Checkpoint(), [mode, ...rest] = process.argv.slice(2);
type Part = { layer: number; from: number; to: number; seconds: number; leaves: string[]; experts: { expert: number; calls: number; cosine: number; error: number }[]; original: string; packed: string };
const b64 = (v: Float64Array) => Buffer.from(Float32Array.from(v).buffer).toString('base64');
const f32 = (s: string) => new Float32Array(Uint8Array.from(Buffer.from(s, 'base64')).buffer);
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** Which eight experts the model's gate picks for each input, and how much each one counts. */
async function route(layer: number, xs: Float64Array[]) {
  const name = `model.layers.${layer}.mlp.gate`, w = await source.matrix(`${name}.weight`, PER, hidden), bias = await source.vector(`${name}.e_score_correction_bias`, PER);
  return xs.map((x) => {
    const score = times(w, PER, hidden, x).map((v) => 1 / (1 + Math.exp(-v)));
    const top = [...score.keys()].sort((a, b) => score[b] + bias[b] - score[a] - bias[a] || a - b).slice(0, CALLED), sum = top.reduce((a, i) => a + score[i], 0);
    return new Map(top.map((i) => [i, (score[i] / sum) * SCALE]));
  });
}

if (mode === 'part') {
  const [layer, from, to] = rest.map(Number), t0 = performance.now(), xs = randomInputs(INPUTS, hidden), picks = await route(layer, xs);
  const original = new Float64Array(INPUTS * hidden), packed = new Float64Array(INPUTS * hidden), leaves: string[] = [], experts: Part['experts'] = [];
  const load = (i: number) => expertWeights(source, (layer - FIRST) * PER + i);
  for (let i = from, next = load(from); i < to; i++) {
    const w = await next;
    if (i + 1 < to) { next = load(i + 1); next.catch(() => {}); }
    const seat = (layer - FIRST) * PER + i, blob = packExpert(w.g, w.u, w.d), mem = new SeatMemory(1), e = seatExpert(mem, blob), cos: number[] = [], err: number[] = [];
    leaves.push(leafHash(seat, blob).toString('hex'));
    xs.forEach((x, k) => {
      const share = picks[k].get(i);
      if (share === undefined && k > 1) return;
      const full = answerOf(w, x), y = answer(mem, e, quantBatch([x], hidden));
      cos.push(cosine(full, y)); err.push(relative(full, y));
      if (share !== undefined) for (let j = 0; j < hidden; j++) { original[k * hidden + j] += share * full[j]; packed[k * hidden + j] += share * y[j]; }
    });
    experts.push({ expert: i, calls: picks.filter((p) => p.has(i)).length, cosine: mean(cos), error: mean(err) });
    if ((i - from) % 16 === 15) console.log(`layer ${layer}: ${i - from + 1} of ${to - from} experts, ${Math.round((performance.now() - t0) / 1000)} s`);
  }
  writeFileSync(rest[3], JSON.stringify({ layer, from, to, seconds: Math.round((performance.now() - t0) / 1000), leaves, experts, original: b64(original), packed: b64(packed) } satisfies Part));
} else if (mode === 'merge') {
  const parts = rest.map((f) => JSON.parse(readFileSync(f, 'utf8')) as Part).sort((a, b) => a.from - b.from), layer = parts[0].layer;
  if (parts.some((p, i) => p.layer !== layer || p.from !== (i ? parts[i - 1].to : 0)) || parts.at(-1)!.to !== PER) throw new Error('these parts do not make one whole layer');
  const add = (k: 'original' | 'packed') => parts.map((p) => f32(p[k])).reduce((a, b) => a.map((v, i) => v + b[i])), full = add('original'), ours = add('packed');
  const per = Array.from({ length: INPUTS }, (_, k) => [full, ours].map((v) => v.subarray(k * hidden, (k + 1) * hidden))), experts = parts.flatMap((p) => p.experts), cos = per.map(([a, b]) => cosine(a, b));
  const stat = (v: number[]) => ({ mean: +mean(v).toFixed(4), least: +Math.min(...v).toFixed(4), most: +Math.max(...v).toFixed(4) });
  const leaves = parts.flatMap((p) => p.leaves), root = merkleRoot(leaves.map((h) => Buffer.from(h, 'hex'))).toString('hex'), first = (layer - FIRST) * PER, expertCosine = stat(experts.map((e) => e.cosine));
  if (process.env.OUT) {
    const head = { model: 'zai-org/GLM-5.2', layer, seats: `${first}-${first + PER - 1}`, seatBytes: seatBytes(), root, inputs: INPUTS, layerCosine: stat(cos), expertCosine, run: process.env.RUN };
    writeFileSync(process.env.OUT, `${JSON.stringify(head).slice(0, -1)},\n"experts": ${JSON.stringify(experts.map((e) => [e.calls, +e.cosine.toFixed(5), +e.error.toFixed(4)]))},\n"leaves": ${JSON.stringify(leaves)}}\n`);
  }
  console.log(JSON.stringify({ layer, seats: experts.length, root, expertCosine, expertError: stat(experts.map((e) => e.error)), layerCosine: stat(cos), layerError: stat(per.map(([a, b]) => relative(a, b))), called: experts.filter((e) => e.calls).length, busiest: [...experts].sort((a, b) => b.calls - a.calls).slice(0, 5).map((e) => `${e.expert}:${e.calls}`) }, null, 1));
} else throw new Error('part or merge');
