// A seat of the live demo's model in a browser tab: node/src/real/holder.ts with what a page can't have taken out. Eight
// bits a weight, 6.3 MB a seat, whole-number sums, so a tab gives the bytes the demo's own machines give.
// node/test/web-moe.test.ts holds the two together.
import { silu } from './exp.ts';
import { KERNELS_WASM } from './kernels.wasm.ts';

/** A model's shape, and the name the chain has for it. */
export type Shape = { name: string; hidden: number; inter: number; layers: number; experts: number };
export const OLMOE: Shape & { files: string } = {
  name: 'OLMoE-1B-7B-0125-Instruct', hidden: 2048, inter: 1024, layers: 16, experts: 64,
  files: 'https://huggingface.co/allenai/OLMoE-1B-7B-0125-Instruct/resolve/b89a7c4bc24fb9e55ce2543c9458ce0ca5c4650e',
};
const ACT_MAX = 2047, W_MAX = 127, PAGE = 65536;

type Kernels = { mem: WebAssembly.Memory; matmul: (w: number, rows: number, cols: number, x: number, t: number, out: number) => void };
type Matrix = { at: number; rows: number; cols: number; scale: Float64Array };

const shapes = (s: Shape) => [[s.inter, s.hidden], [s.inter, s.hidden], [s.hidden, s.inter]] as const;
export const partNames = ['gate_proj', 'up_proj', 'down_proj'] as const;
export const seatBytes = (s: Shape) => shapes(s).reduce((n, [rows, cols]) => n + rows * cols + rows * 8, 0);
/** What has to be read from the model's files for one seat: 16 bits a weight. */
export const readBytes = (s: Shape) => shapes(s).reduce((n, [rows, cols]) => n + rows * cols * 2, 0);
export const seatPlace = (s: Shape, seat: number) => ({ layer: Math.floor(seat / s.experts), expert: seat % s.experts });
export const tensorOf = (s: Shape, seat: number, part: (typeof partNames)[number]) => { const { layer, expert } = seatPlace(s, seat); return `model.layers.${layer}.mlp.experts.${expert}.${part}.weight`; };

/** Gate, up and down as the files have them (bfloat16), packed the way every machine packs them. */
export function packSeat(raw: Uint8Array[], s: Shape): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(seatBytes(s)), view = new DataView(out.buffer);
  let at = 0;
  shapes(s).forEach(([rows, cols], i) => {
    const b = raw[i], row = new Float32Array(cols), bits = new Uint32Array(row.buffer), scales = at + rows * cols;
    if (b.length !== rows * cols * 2) throw new Error(`a part of the seat is ${b.length} bytes, not ${rows * cols * 2}`);
    for (let r = 0; r < rows; r++, at += cols) {
      const from = r * cols * 2;
      let most = 0;
      for (let c = 0; c < cols; c++) {
        bits[c] = (b[from + 2 * c] | (b[from + 2 * c + 1] << 8)) << 16;
        const v = Math.abs(row[c]);
        if (v > most) most = v;
      }
      const scale = most / W_MAX;
      view.setFloat64(scales + r * 8, scale, true);
      if (scale > 0) for (let c = 0; c < cols; c++) out[at + c] = Math.max(-W_MAX, Math.min(W_MAX, Math.round(row[c] / scale)));
    }
    at += rows * 8;
  });
  return out;
}

/** The fingerprint the demo's machines print for the same seat. */
export async function print(bytes: Uint8Array): Promise<Uint8Array> {
  const name = new TextEncoder().encode('quorum/expert/1'), all = new Uint8Array(name.length + bytes.length);
  all.set(name);
  all.set(bytes, name.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
}

/** The root over a list of fingerprints, 32 bytes each: what the model's account on chain says. */
export async function rootOf(prints: Uint8Array): Promise<Uint8Array> {
  let level = Array.from({ length: prints.length / 32 }, (_, i) => prints.subarray(i * 32, i * 32 + 32));
  while (level.length > 1) {
    const now = level;
    level = await Promise.all(Array.from({ length: Math.ceil(now.length / 2) }, async (_, i) => {
      const both = new Uint8Array(65);
      both[0] = 1;
      both.set(now[2 * i], 1);
      both.set(now[2 * i + 1] ?? now[2 * i], 33);
      return new Uint8Array(await crypto.subtle.digest('SHA-256', both));
    }));
  }
  return level[0];
}

/** Seats in memory, and what they answer. */
export class MoeSeats {
  readonly name: string;
  readonly vector: number;
  readonly expects: string;
  private readonly k: Kernels;
  private readonly held = new Map<number, Matrix[]>();
  /** Room for one vector, and for one matrix's sums, before the first seat. */
  private readonly sums: number;
  private top: number;

  constructor(readonly shape: Shape) {
    const { hidden, inter } = shape, widest = Math.max(hidden, inter);
    this.name = shape.name;
    this.vector = 8 + hidden * 2;
    this.expects = `${this.vector} bytes: a float64 scale and ${hidden} integers of 12 bits`;
    this.k = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(KERNELS_WASM), (c) => c.charCodeAt(0)))).exports as unknown as Kernels;
    this.sums = Math.ceil((widest * 2) / 16) * 16;
    this.top = this.sums + widest * 4;
    this.room(this.top);
  }

  get seats() { return [...this.held.keys()]; }
  has(seat: number) { return this.held.has(seat); }

  private room(end: number) {
    const have = this.k.mem.buffer.byteLength;
    if (end > have) this.k.mem.grow(Math.ceil((end - have) / PAGE));
  }

  /** Puts a seat in memory. Only for bytes that were checked against the chain: this doesn't. */
  sit(seat: number, bytes: Uint8Array) {
    if (bytes.length !== seatBytes(this.shape)) throw new Error('not a whole seat');
    if (this.held.has(seat)) return;
    let from = 0;
    this.held.set(seat, shapes(this.shape).map(([rows, cols]) => {
      const at = Math.ceil(this.top / 16) * 16, n = rows * cols;
      this.top = at + n;
      this.room(this.top);
      new Uint8Array(this.k.mem.buffer, at, n).set(bytes.subarray(from, from + n));
      const scale = new Float64Array(bytes.slice(from + n, from + n + rows * 8).buffer);
      from += n + rows * 8;
      return { at, rows, cols, scale };
    }));
  }

  private times(m: Matrix, q: Int16Array, by: number): Float64Array {
    new Int16Array(this.k.mem.buffer, 0, m.cols).set(q);
    this.k.matmul(m.at, m.rows, m.cols, 0, 1, this.sums);
    const sums = new Int32Array(this.k.mem.buffer, this.sums, m.rows);
    return Float64Array.from(sums, (v, r) => v * m.scale[r] * by);
  }

  /** One vector in, the asked seats' answers out, end to end. Null when it is not a vector a floor sends. */
  answer(seats: number[], x: Uint8Array): Uint8Array<ArrayBuffer> | null {
    const { hidden, inter } = this.shape;
    if (x.length !== this.vector) return null;
    const v = new DataView(x.buffer, x.byteOffset, x.byteLength), by = v.getFloat64(0, true), q = new Int16Array(hidden);
    if (!Number.isFinite(by) || by < 0) return null;
    for (let i = 0; i < hidden; i++) { q[i] = v.getInt16(8 + i * 2, true); if (q[i] > ACT_MAX || q[i] < -ACT_MAX) return null; }
    const out = new Float32Array(seats.length * hidden);
    seats.forEach((s, i) => {
      const [gate, up, down] = this.held.get(s)!, g = this.times(gate, q, by), u = this.times(up, q, by), h = new Float64Array(inter), hq = new Int16Array(inter);
      let most = 0;
      for (let j = 0; j < inter; j++) { h[j] = silu(g[j]) * u[j]; most = Math.max(most, Math.abs(h[j])); }
      const step = most / ACT_MAX;
      if (step > 0) for (let j = 0; j < inter; j++) hq[j] = Math.max(-ACT_MAX, Math.min(ACT_MAX, Math.round(h[j] / step)));
      out.set(this.times(down, hq, step), i * hidden);
    });
    return new Uint8Array(out.buffer);
  }
}
