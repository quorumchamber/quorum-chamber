// Reads named tensors out of the published GLM-5.2 checkpoint by byte range, into memory, and nothing else. For CI machines:
// nothing here writes weights to disk, and it is not meant for a laptop we work from.
export const REPO = 'https://huggingface.co/zai-org/GLM-5.2/resolve/main', FIRST = 3, PER = 256, LAYERS = 75;

export async function get(file: string, from?: number, to?: number): Promise<Uint8Array<ArrayBuffer>> {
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
export const header = (file: string) => {
  if (!headers.has(file)) headers.set(file, (async () => {
    const n = Number(new DataView((await get(file, 0, 7)).buffer).getBigUint64(0, true));
    return { at: 8 + n, t: JSON.parse(Buffer.from(await get(file, 8, 7 + n)).toString()) };
  })());
  return headers.get(file)!;
};

export const map = JSON.parse(Buffer.from(await get('model.safetensors.index.json')).toString()).weight_map as Record<string, string>;

export async function matrix(name: string, rows: number, cols: number): Promise<Float32Array> {
  const { at, t } = await header(map[name]), e = t[name];
  if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error(`${name} is ${e.dtype} ${e.shape}, expected BF16 ${rows},${cols}`);
  const b = await get(map[name], at + e.data_offsets[0], at + e.data_offsets[1] - 1), v = new DataView(b.buffer), up = new Uint32Array(rows * cols);
  for (let i = 0; i < up.length; i++) up[i] = v.getUint16(i * 2, true) << 16;
  return new Float32Array(up.buffer);
}


/** One matrix times one vector, in float64: the reference a seat is compared with. */
export const times = (w: Float32Array, rows: number, cols: number, x: ArrayLike<number>) => Float64Array.from({ length: rows }, (_, r) => {
  let s = 0;
  for (let c = 0, o = r * cols; c < cols; c++) s += w[o + c] * x[c];
  return s;
});
export const silu = (v: number) => v / (1 + Math.exp(-v));

/** The same random inputs on every machine and every run. */
export function randomInputs(count: number, size: number, seed = 52): Float64Array[] {
  let state = seed;
  const rnd = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  return Array.from({ length: count }, () => Float64Array.from({ length: size }, normal));
}
export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; } return ab / Math.sqrt(aa * bb); };
export const relative = (ref: ArrayLike<number>, y: ArrayLike<number>) => { let dd = 0, rr = 0; for (let i = 0; i < ref.length; i++) { dd += (ref[i] - y[i]) ** 2; rr += ref[i] ** 2; } return Math.sqrt(dd / rr); };
