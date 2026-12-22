// Reads named tensors out of the published GLM-5.2 checkpoint by byte range, into memory: an expert is 75.5 MB of a 1.5 TB
// model, and nothing else is asked for. The files are the model authors' own, so a seat needs no copy hosted by anyone else.
// One revision of them for good: the root on chain is made from these bytes, so a later edit of the model page changes nothing.
export const GLM_REVISION = 'cf457fa734ab149ffef225f80893eb38c6ff5cdc';
export const GLM_REPO = `https://huggingface.co/zai-org/GLM-5.2/resolve/${GLM_REVISION}`;
/** The first layer that has experts, how many each such layer has, and how many such layers there are. */
export const FIRST = 3, PER = 256, LAYERS = 75;

type Entry = { dtype: string; shape: number[]; data_offsets: [number, number] };

export class Checkpoint {
  private readonly headers = new Map<string, Promise<{ at: number; t: Record<string, Entry> }>>();
  private files: Promise<Record<string, string>> | null = null;

  constructor(readonly base = GLM_REPO, private readonly wait = 2000) {}

  async get(file: string, from?: number, to?: number): Promise<Uint8Array<ArrayBuffer>> {
    for (let go = 1; ; go++) {
      const r = await this.once(file, from, to).catch((e: Error) => e);
      if (!(r instanceof Error)) return r;
      if (go === 4) throw new Error(`could not read ${file}: ${r.message}`);
      await new Promise((ok) => setTimeout(ok, go * this.wait));
    }
  }

  private async once(file: string, from?: number, to?: number): Promise<Uint8Array<ArrayBuffer>> {
    const r = await fetch(`${this.base}/${file}`, { headers: from === undefined ? {} : { range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(300_000) });
    if (r.status !== (from === undefined ? 200 : 206)) { await r.body?.cancel(); throw new Error(`the server said ${r.status}`); }
    const b = new Uint8Array(await r.arrayBuffer());
    if (from !== undefined && b.length !== to! - from + 1) throw new Error(`asked for ${to! - from + 1} bytes, got ${b.length}`);
    return b;
  }

  /** Which file a tensor is in, and where in that file. */
  private async find(name: string) {
    this.files ??= this.get('model.safetensors.index.json').then((b) => JSON.parse(Buffer.from(b).toString()).weight_map);
    const file = (await this.files)[name];
    if (!file) throw new Error(`the model has no ${name}`);
    if (!this.headers.has(file)) this.headers.set(file, (async () => {
      const n = Number(new DataView((await this.get(file, 0, 7)).buffer).getBigUint64(0, true));
      return { at: 8 + n, t: JSON.parse(Buffer.from(await this.get(file, 8, 7 + n)).toString()) };
    })());
    const { at, t } = await this.headers.get(file)!, e = t[name];
    return { file, dtype: e.dtype, shape: e.shape, from: at + e.data_offsets[0], to: at + e.data_offsets[1] - 1 };
  }

  /** Rows `from` to `to` of a matrix as float32, exactly. */
  async rows(name: string, from: number, to: number, rows: number, cols: number): Promise<Float32Array> {
    const e = await this.find(name);
    if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error(`${name} is ${e.dtype} ${e.shape}, expected BF16 ${rows},${cols}`);
    return widen(await this.get(e.file, e.from + from * cols * 2, e.from + to * cols * 2 - 1));
  }

  matrix(name: string, rows: number, cols: number): Promise<Float32Array> {
    return this.rows(name, 0, rows, rows, cols);
  }

  async vector(name: string, size: number): Promise<Float32Array> {
    const e = await this.find(name);
    if (!['F32', 'BF16'].includes(e.dtype) || e.shape.length !== 1 || e.shape[0] !== size) throw new Error(`${name} is ${e.dtype} ${e.shape}, expected ${size} floats`);
    const b = await this.get(e.file, e.from, e.to);
    return e.dtype === 'F32' ? new Float32Array(b.buffer) : widen(b);
  }
}

/** BF16 is the top half of a float32. */
function widen(b: Uint8Array<ArrayBuffer>): Float32Array {
  const v = new DataView(b.buffer), up = new Uint32Array(b.length / 2);
  for (let i = 0; i < up.length; i++) up[i] = v.getUint16(i * 2, true) << 16;
  return new Float32Array(up.buffer);
}
