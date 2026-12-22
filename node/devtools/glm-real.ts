// Real GLM-5.2 experts, packed the way a seat holds them and compared with the published weights.
//
// Reads only the experts it is asked for, by byte range, straight from the published checkpoint: about 75 MB each, kept in
// memory. Runs on a CI machine (.github/workflows/glm-real.yml), not on a laptop we work from.
//   npx tsx devtools/glm-real.ts 0 9600 19199
// PAIRS=9600 also prints that seat's first answer next to the original's, 6,144 numbers each, for a figure.
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { quantBatch } from '../src/real/arena.ts';
import { GLM_EXPERT, SeatMemory, answer, packExpert, seatBytes, seatExpert } from '../src/glm/q4.ts';

const REPO = 'https://huggingface.co/zai-org/GLM-5.2/resolve/main', FIRST = 3, PER = 256, LAYERS = 75, INPUTS = 16;
const { hidden, inter } = GLM_EXPERT;
const seats = process.argv.slice(2).map(Number);
if (!seats.length || seats.some((s) => !Number.isInteger(s) || s < 0 || s >= PER * LAYERS)) throw new Error(`name seats between 0 and ${PER * LAYERS - 1}`);

async function get(file: string, from?: number, to?: number): Promise<Uint8Array<ArrayBuffer>> {
  for (let go = 1; ; go++) {
    const r = await fetch(`${REPO}/${file}`, { headers: from === undefined ? {} : { range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(120_000) }).catch((e: Error) => e);
    if (!(r instanceof Error) && r.status === (from === undefined ? 200 : 206)) {
      const b = new Uint8Array(await r.arrayBuffer());
      if (from !== undefined && b.length !== to! - from + 1) throw new Error(`${file}: asked for ${to! - from + 1} bytes, got ${b.length}`);
      return b;
    }
    if (go === 4) throw new Error(`${file}: ${r instanceof Error ? r.message : r.status}`);
    await new Promise((ok) => setTimeout(ok, go * 2000));
  }
}

type Entry = { dtype: string; shape: number[]; data_offsets: [number, number] };
const headers = new Map<string, Promise<{ at: number; t: Record<string, Entry> }>>();
const header = (file: string) => {
  if (!headers.has(file)) headers.set(file, (async () => {
    const n = Number(new DataView((await get(file, 0, 7)).buffer).getBigUint64(0, true));
    return { at: 8 + n, t: JSON.parse(Buffer.from(await get(file, 8, 7 + n)).toString()) };
  })());
  return headers.get(file)!;
};

const map = JSON.parse(Buffer.from(await get('model.safetensors.index.json')).toString()).weight_map as Record<string, string>;

async function matrix(name: string, rows: number, cols: number): Promise<Float32Array> {
  const { at, t } = await header(map[name]), e = t[name];
  if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error(`${name} is ${e.dtype} ${e.shape}, expected BF16 ${rows},${cols}`);
  const b = await get(map[name], at + e.data_offsets[0], at + e.data_offsets[1] - 1), v = new DataView(b.buffer), up = new Uint32Array(rows * cols);
  for (let i = 0; i < up.length; i++) up[i] = v.getUint16(i * 2, true) << 16;
  return new Float32Array(up.buffer);
}

const times = (w: Float32Array, rows: number, cols: number, x: ArrayLike<number>) => Float64Array.from({ length: rows }, (_, r) => {
  let s = 0;
  for (let c = 0, o = r * cols; c < cols; c++) s += w[o + c] * x[c];
  return s;
});
const silu = (v: number) => v / (1 + Math.exp(-v));

let state = 52;
const rnd = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const xs = Array.from({ length: INPUTS }, () => Float64Array.from({ length: hidden }, normal));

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
      let dot = 0, yy = 0, ff = 0, dd = 0;
      full[k].forEach((f, i) => { dot += f * y[i]; yy += y[i] ** 2; ff += f * f; dd += (f - y[i]) ** 2; });
      cos.push(dot / Math.sqrt(yy * ff)); err.push(Math.sqrt(dd / ff));
    });
    return { same, ms: ms.sort((a, b) => a - b)[ms.length >> 1], cos: mean(cos), worst: Math.min(...cos), err: mean(err) };
  };
  const t0 = performance.now(), blob = packExpert(g, u, d), packS = (performance.now() - t0) / 1000, s = score(blob, true), plain = score(packExpert(g, u, d, GLM_EXPERT, false));
  out.push({ seat, layer, expert, bytes: blob.length, sha256: createHash('sha256').update(blob).digest('hex').slice(0, 16), packS: +packS.toFixed(1), medianMs: +s.ms.toFixed(2), cosine: +s.cos.toFixed(5), worst: +s.worst.toFixed(5), error: +s.err.toFixed(4), plainError: +plain.err.toFixed(4), wasmEqualsJs: s.same });
}
console.log(JSON.stringify({ model: 'zai-org/GLM-5.2', cpu: cpus()[0].model, cores: cpus().length, node: process.version, inputs: `${INPUTS} random vectors`, seatBytes: seatBytes() }));
console.table(out);
if (out.some((o) => !o.wasmEqualsJs || o.bytes !== seatBytes() || !(o.cosine > 0.9))) process.exitCode = 1;
