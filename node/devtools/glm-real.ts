// Real GLM-5.2 experts, packed the way a seat holds them and compared with the published weights.
//
// Reads only the experts it is asked for, by byte range, straight from the published checkpoint: about 75 MB each, kept in
// memory. Runs on a CI machine (.github/workflows/glm-real.yml), not on a laptop we work from.
//   npx tsx devtools/glm-real.ts 0 9600 19199
// PAIRS=9600 also prints that seat's first answer next to the original's, 6,144 numbers each, for a figure.
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { FIRST, LAYERS, PER, cosine, matrix, randomInputs, relative, silu, times } from './glm-checkpoint.ts';
import { quantBatch } from '../src/real/arena.ts';
import { GLM_EXPERT, SeatMemory, answer, packExpert, seatBytes, seatExpert } from '../src/glm/q4.ts';

const INPUTS = 16;
const { hidden, inter } = GLM_EXPERT;
const seats = process.argv.slice(2).map(Number);
if (!seats.length || seats.some((s) => !Number.isInteger(s) || s < 0 || s >= PER * LAYERS)) throw new Error(`name seats between 0 and ${PER * LAYERS - 1}`);

const xs = randomInputs(INPUTS, hidden);

const rows = await Promise.all(seats.map(async (seat) => {
  const layer = FIRST + Math.floor(seat / PER), expert = seat % PER, name = (m: string) => `model.layers.${layer}.mlp.experts.${expert}.${m}_proj.weight`;
  const [g, u, d] = await Promise.all([matrix(name('gate'), inter, hidden), matrix(name('up'), inter, hidden), matrix(name('down'), hidden, inter)]);
  return { seat, layer, expert, g, u, d };
}));

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const out = [];
for (const { seat, layer, expert, g, u, d } of rows) {
  const full = xs.map((x) => { const a = times(g, inter, hidden, x), b = times(u, inter, hidden, x); return times(d, hidden, inter, a.map((v, i) => silu(v) * b[i])); });
  const score = (blob: Uint8Array, show = false) => {
    const mem = new SeatMemory(1), e = seatExpert(mem, blob), cos: number[] = [], err: number[] = [], ms: number[] = [];
    let same = true;
    xs.forEach((x, k) => {
      const q = quantBatch([x], hidden);
      let y: Float32Array = new Float32Array();
      for (let go = 0; go < 6; go++) { const a = performance.now(); y = answer(mem, e, q); ms.push(performance.now() - a); }
      if (k === 0 && Number(process.env.PAIRS) === seat && show) {
        const top = Math.max(...full[k].map(Math.abs), ...y.map(Math.abs)), b64 = (v: ArrayLike<number>) => Buffer.from(Int16Array.from(v, (n) => Math.round((n / top) * 32767)).buffer).toString('base64');
        console.log(`PAIRS ${JSON.stringify({ seat, layer, expert, top, original: b64(full[k]), packed: b64(y) })}`);
      }
      if (k < 2) same &&= Buffer.from(y.buffer).equals(Buffer.from(answer(mem, e, q, true).buffer));
      cos.push(cosine(full[k], y)); err.push(relative(full[k], y));
    });
    return { same, ms: ms.sort((a, b) => a - b)[ms.length >> 1], cos: mean(cos), worst: Math.min(...cos), err: mean(err) };
  };
  const t0 = performance.now(), blob = packExpert(g, u, d), packS = (performance.now() - t0) / 1000, s = score(blob, true), plain = score(packExpert(g, u, d, GLM_EXPERT, false));
  out.push({ seat, layer, expert, bytes: blob.length, sha256: createHash('sha256').update(blob).digest('hex').slice(0, 16), packS: +packS.toFixed(1), medianMs: +s.ms.toFixed(2), cosine: +s.cos.toFixed(5), worst: +s.worst.toFixed(5), error: +s.err.toFixed(4), plainError: +plain.err.toFixed(4), wasmEqualsJs: s.same });
}
console.log(JSON.stringify({ model: 'zai-org/GLM-5.2', cpu: cpus()[0].model, cores: cpus().length, node: process.version, inputs: `${INPUTS} random vectors`, seatBytes: seatBytes() }));
console.table(out);
if (out.some((o) => !o.wasmEqualsJs || o.bytes !== seatBytes() || !(o.cosine > 0.9))) process.exitCode = 1;
