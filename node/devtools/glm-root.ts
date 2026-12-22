// Checks every packed layer of GLM-5.2 kept in docs/glm and folds them toward the one root that goes on chain.
// A layer is 256 seats, a whole branch of the seat tree, so the 75 layer roots fold to the same root as all 19,200 prints.
//   npx tsx devtools/glm-root.ts            what is packed, what is missing, and the root once nothing is
//   LIST=weights-root.json npx tsx devtools/glm-root.ts   also writes the file `mainnet.ts list-model` takes, for packed seats
//   PRINTS=prints.bin npx tsx devtools/glm-root.ts     also writes the prints, 32 bytes a seat in seat order (614 KB when complete)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { FIRST, GLM_REVISION, LAYERS, PER } from '../src/glm/checkpoint.ts';
import { seatBytes, seatLayout } from '../src/glm/q4.ts';
import { GLM_5_2, type WeightsFile } from '../src/model/glm.ts';
import { merkleRoot } from '../src/model/merkle.ts';

const dir = new URL('../../docs/glm/', import.meta.url), seen = new Map<string, number>(), done = new Map<number, Buffer[]>();
for (const file of readdirSync(dir).filter((f) => /^layer-\d+\.json$/.test(f))) {
  const d = JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as { layer: number; seats: string; seatBytes: number; root: string; leaves: string[]; experts: unknown[] };
  const wrong = (what: string) => { throw new Error(`${file}: ${what}`); };
  const first = (d.layer - FIRST) * PER;
  if (file !== `layer-${d.layer}.json` || d.layer < FIRST || d.layer >= FIRST + LAYERS) wrong(`it says it is layer ${d.layer}`);
  if (d.seats !== `${first}-${first + PER - 1}`) wrong(`seats ${d.seats} are not this layer's`);
  if (d.seatBytes !== seatBytes()) wrong(`a seat of ${d.seatBytes} bytes`);
  if (d.leaves.length !== PER || d.experts.length !== PER || d.leaves.some((l) => !/^[0-9a-f]{64}$/.test(l))) wrong('it does not hold 256 prints');
  d.leaves.forEach((l, i) => { if (seen.has(l)) wrong(`seat ${first + i} has the print of seat ${seen.get(l)}`); seen.set(l, first + i); });
  const leaves = d.leaves.map((l) => Buffer.from(l, 'hex'));
  if (merkleRoot(leaves).toString('hex') !== d.root) wrong('its prints do not fold to its root');
  done.set(d.layer, leaves);
}
const missing = Array.from({ length: LAYERS }, (_, i) => FIRST + i).filter((l) => !done.has(l)), order = [...done.keys()].sort((a, b) => a - b);
console.log(`${done.size} of ${LAYERS} layers, ${done.size * PER} of ${LAYERS * PER} seats, every print checked against its layer's root`);
if (missing.length) console.log(`missing: ${missing.join(' ')}`);
else {
  const root = merkleRoot(order.map((l) => merkleRoot(done.get(l)!)));
  if (!root.equals(merkleRoot(order.flatMap((l) => done.get(l)!)))) throw new Error('the layer roots and the prints fold to different roots');
  console.log(`root ${root.toString('hex')}`);
  if (process.env.LIST) {
    const { name: model, layers, dense, experts, topK, hidden, seats } = GLM_5_2, layout = seatLayout();
    if (layout.reduce((n, m) => n + m.bytes, 0) !== seatBytes()) throw new Error('the layout does not add up to a seat');
    const file: WeightsFile & { revision: string } = { model, layers, dense, experts, topK, hidden, expertBytes: seatBytes(), leaves: seats, root: root.toString('hex'), layout, files: 282, revision: GLM_REVISION, createdAt: new Date().toISOString() };
    writeFileSync(process.env.LIST, `${JSON.stringify(file, null, 1)}\n`);
  }
  if (process.env.PRINTS) writeFileSync(process.env.PRINTS, Buffer.concat(order.flatMap((l) => done.get(l)!)));
}
