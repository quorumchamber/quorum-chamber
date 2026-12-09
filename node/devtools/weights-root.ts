// The GLM-5.2 weights root, for `pnpm mainnet list-model`. Run it on the machine that already holds the checkpoint:
// it reads every routed expert once, in seat order, and never loads a whole tensor into memory.
//
//   pnpm weights-root --dir <checkpoint dir> [--out weights-root.json] [--leaves weights-leaves.bin]
//
// weights-root.json carries the shape, the bytes per expert, the tensor layout and the root. weights-leaves.bin is the
// 19,200 leaf hashes back to back (32 bytes each, seat order), which is all a node needs to prove its seat.
import { writeFileSync } from 'node:fs';
import { GLM_5_2, type WeightsFile } from '../src/model/glm.ts';
import { checkpointRoot, configShape, indexCheckpoint } from '../src/model/weights.ts';

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const dir = flag('dir');
if (!dir) {
  console.error('usage: pnpm weights-root --dir <checkpoint dir> [--out weights-root.json] [--leaves weights-leaves.bin]');
  process.exit(2);
}
const out = flag('out') ?? 'weights-root.json';
const leavesOut = flag('leaves') ?? 'weights-leaves.bin';
const g = GLM_5_2;

const cfg = await configShape(dir);
const want = { layers: g.layers, dense: g.dense, experts: g.experts, topK: g.topK, hidden: g.hidden };
for (const k of Object.keys(want) as (keyof typeof want)[]) {
  if (cfg[k] !== want[k]) throw new Error(`config.json ${k} is ${cfg[k]}, GLM-5.2 seats need ${want[k]}`);
}
const { experts, files } = await indexCheckpoint(dir);
console.log(`${files} shards, ${experts.size} routed experts indexed`);
if (experts.size < g.seats) throw new Error(`only ${experts.size} of ${g.seats} experts found`);

const started = Date.now();
let last = 0;
const r = await checkpointRoot(experts, g, (seat, total) => {
  const now = Date.now();
  if (now - last < 5000 && seat !== total - 1) return;
  last = now;
  const done = seat + 1;
  const eta = ((now - started) / done) * (total - done);
  console.log(`  ${done.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} seats, about ${Math.ceil(eta / 60000)} min left`);
});

const file: WeightsFile = {
  model: g.name, layers: g.layers, dense: g.dense, experts: g.experts, topK: g.topK, hidden: g.hidden,
  expertBytes: r.expertBytes, leaves: r.leaves.length, root: r.root.toString('hex'), layout: r.layout, files,
  createdAt: new Date().toISOString(),
};
writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
writeFileSync(leavesOut, Buffer.concat(r.leaves));
console.log(`root ${file.root}`);
console.log(`${r.expertBytes.toLocaleString('en-US')} bytes per expert, ${r.layout.length} tensors each`);
console.log(`wrote ${out} and ${leavesOut} in ${Math.round((Date.now() - started) / 1000)} s`);
