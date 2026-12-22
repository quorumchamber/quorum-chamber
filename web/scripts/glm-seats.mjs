// Every packed GLM-5.2 seat's fingerprint and how close its answers are, from docs/glm/layer-*.json to files the atlas reads.
//   node web/scripts/glm-seats.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const DENSE = 3, LAYERS = 75, PER = 256, from = (l) => new URL(`../../docs/glm/layer-${l + DENSE}.json`, import.meta.url), to = new URL('../public/glm/', import.meta.url);
mkdirSync(to, { recursive: true });
const cosine = Buffer.alloc(LAYERS * PER * 2), size = JSON.parse(readFileSync(from(0), 'utf8')).seatBytes;
let low = 1, high = 0;
for (let l = 0; l < LAYERS; l++) {
  const d = JSON.parse(readFileSync(from(l), 'utf8'));
  if (d.layer !== l + DENSE || d.leaves.length !== PER || d.experts.length !== PER || d.seatBytes !== size) throw new Error(`layer ${l + DENSE} is not a whole layer`);
  writeFileSync(new URL(`${l + DENSE}.bin`, to), Buffer.concat(d.leaves.map((h) => { const b = Buffer.from(h, 'hex'); if (b.length !== 32) throw new Error('a fingerprint is 32 bytes'); return b; })));
  d.experts.forEach(([, c], i) => { low = Math.min(low, c); high = Math.max(high, c); cosine.writeUInt16LE(Math.round(c * 10_000), (l * PER + i) * 2); });
}
writeFileSync(new URL('agreement.bin', to), cosine);
console.log({ seats: LAYERS * PER, seatBytes: size, agreement: [low, high], sha256: createHash('sha256').update(cosine).digest('hex').slice(0, 12) });
