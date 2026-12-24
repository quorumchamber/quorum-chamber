// GLM-5.2 next to GLM-5.4: is seat 9,600 of one still seat 9,600 of the other? Reads the 75 tables that choose experts from both
// published models, 3 MB each, and a few whole experts. Runs on a CI machine (.github/workflows/glm-kin.yml).
//   npx tsx devtools/glm-kin.ts layers 3 41 out/a.json
//   npx tsx devtools/glm-kin.ts experts "0 9600 19199"
//   npx tsx devtools/glm-kin.ts merge out/a.json out/b.json
import './github-only.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { Checkpoint, FIRST, GLM54_REPO, GLM_REPO, LAYERS, PER } from '../src/glm/checkpoint.ts';
import { cosine, expertWeights, original, randomInputs } from '../src/glm/trial.ts';
import { GLM_EXPERT } from '../src/glm/q4.ts';
import { kin, weightsKin } from './kin.ts';

type Row = { layer: number; kept: number; own: number[]; best: number[]; other: number[] };
const [what, ...args] = process.argv.slice(2), { hidden } = GLM_EXPERT, old = new Checkpoint(GLM_REPO), now = new Checkpoint(GLM54_REPO);
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1], r4 = (v: number) => +v.toFixed(4);

if (what === 'layers') {
  const rows: Row[] = [];
  for (let layer = Number(args[0]); layer < Number(args[1]); layer++) {
    const name = `model.layers.${layer}.mlp.gate.weight`, [a, b] = await Promise.all([old.matrix(name, PER, hidden), now.matrix(name, PER, hidden)]);
    const k = kin(a, b, PER, hidden), kept = [...k.best].filter((j, i) => i === j).length;
    rows.push({ layer, kept, own: [...k.own].map(r4), best: [...k.best], other: [...k.other].map(r4) });
    console.log(`layer ${layer}: ${kept} of ${PER} rows are closest to their own number, own ${mid(rows.at(-1)!.own)}, next best ${mid(rows.at(-1)!.other)}`);
  }
  writeFileSync(args[2], JSON.stringify(rows));
} else if (what === 'experts') {
  for (const seat of args[0].split(' ').map(Number)) {
    const next = seat % PER === PER - 1 ? seat - 1 : seat + 1, [a, b, c] = await Promise.all([expertWeights(old, seat), expertWeights(now, seat), expertWeights(now, next)]);
    const xs = randomInputs(8, hidden), mean = (w: typeof a) => xs.reduce((s, x) => s + cosine(original(a, x), original(w, x)), 0) / xs.length;
    const same = weightsKin(a, b), away = weightsKin(a, c);
    console.log(JSON.stringify({ seat, layer: FIRST + Math.floor(seat / PER), expert: seat % PER, weights: [same.g, same.u, same.d].map(r4), answers: r4(mean(b)), neighbor: next, neighborWeights: [away.g, away.u, away.d].map(r4), neighborAnswers: r4(mean(c)) }));
  }
} else if (what === 'merge') {
  const rows = args.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Row[]).sort((a, b) => a.layer - b.layer);
  if (rows.length !== LAYERS || rows.some((r, i) => r.layer !== FIRST + i)) throw new Error(`${rows.length} layers, expected ${LAYERS}`);
  const own = rows.flatMap((r) => r.own), kept = rows.reduce((s, r) => s + r.kept, 0);
  console.log(JSON.stringify({ seats: own.length, kept, ownMedian: mid(own), ownLowest: Math.min(...own), otherMedian: mid(rows.flatMap((r) => r.other)), otherHighest: Math.max(...rows.flatMap((r) => r.other)), byLayer: rows.map((r) => [r.layer, r.kept, mid(r.own), mid(r.other)]) }));
  // One byte a seat for the map on the site: how close it stayed, finer the closer it is. cosine = 1 - 2^(-byte / 24)
  writeFileSync('out/kin.bin', Uint8Array.from([...own, ...rows.flatMap((r) => r.other)], (v) => Math.max(0, Math.min(255, Math.round(-24 * Math.log2(1 - Math.min(v, 0.9999)))))));
  writeFileSync('out/kin.json', JSON.stringify(rows));
  const far = own.map((v, seat) => ({ v, seat })).sort((x, y) => x.v - y.v).slice(0, 12);
  console.log(`changed most: ${far.map((f) => `${f.seat} ${f.v}`).join(', ')}`);
} else throw new Error('layers, experts or merge');
