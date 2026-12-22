// The packed layers of GLM-5.2, from docs/glm/layer-*.json to the few numbers the site shows.
//   node web/scripts/glm-layers.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const from = new URL('../../docs/glm/', import.meta.url), to = new URL('../src/data/glm-layers.json', import.meta.url);
const layers = readdirSync(from).filter((f) => /^layer-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(new URL(f, from), 'utf8')))
  .map((d) => ({ layer: d.layer, root: d.root, agreement: d.layerCosine.mean })).sort((a, b) => a.layer - b.layer);
if (layers.some((l) => l.layer < 3 || l.layer > 77 || !/^[0-9a-f]{64}$/.test(l.root)) || new Set(layers.map((l) => l.layer)).size !== layers.length) throw new Error('a layer record is wrong');
writeFileSync(to, `${JSON.stringify(layers, null, 1)}\n`);
console.log(`${layers.length} of 75 layers, ${layers.length * 256} of 19,200 seats, agreement ${Math.min(...layers.map((l) => l.agreement))} to ${Math.max(...layers.map((l) => l.agreement))}`);
