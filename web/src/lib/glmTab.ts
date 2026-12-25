// Seats of a small GLM in a browser tab: node/src/glm/runtime.ts with what a page can't have taken out. Four bits a weight,
// 5 MB a seat, whole-number sums, so a tab gives the bytes every other holder's machine gives.
// node/test/web-glm-tab.test.ts holds the two together.
import { FLASH_REPO, widen } from './checkpoint.ts';
import { loadSeats, type LoadOptions } from './moeLoad.ts';
import { packMatrix } from './pack4.ts';
import { TrialSeat, matrixBytes, runnable, type Held, type Kernel } from './trial.ts';

/** `layers` are the ones that have experts, `first` where they start in the model's files. */
export type GlmShape = { name: string; hidden: number; inter: number; first: number; layers: number; experts: number };
export const FLASH: GlmShape & { files: string } = { name: 'GLM-4.7-Flash', hidden: 2048, inter: 1536, first: 1, layers: 46, experts: 64, files: FLASH_REPO };

const IN_MOST = 2047, OUT_MOST = 32767, BLOCK = 64;
const parts = (s: GlmShape) => [['gate_proj', s.inter, s.hidden], ['up_proj', s.inter, s.hidden], ['down_proj', s.hidden, s.inter]] as const;
export const glmSeatBytes = (s: GlmShape) => parts(s).reduce((n, [, rows, cols]) => n + matrixBytes(rows, cols), 0);
/** What has to be read from the model's files for one seat: 16 bits a weight. */
export const glmReadBytes = (s: GlmShape) => parts(s).reduce((n, [, rows, cols]) => n + rows * cols * 2, 0);

/** The fingerprint on chain is taken of the seat's number and its bytes. */
export async function glmPrint(seat: number, bytes: Uint8Array): Promise<Uint8Array> {
  const name = new TextEncoder().encode('quorum/expert/1'), all = new Uint8Array(name.length + 4 + bytes.length);
  all.set(name);
  new DataView(all.buffer).setUint32(name.length, seat, true);
  all.set(bytes, name.length + 4);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
}

/** One matrix of the largest products there are, then of mixed ones, through this browser's kernel. */
function hardest(runs: Kernel): Float32Array[] {
  const hidden = 2 * BLOCK, inter = BLOCK, t = new TrialSeat(runs, hidden, inter), blob = new Uint8Array(2 * matrixBytes(inter, hidden) + matrixBytes(hidden, inter)), v = new DataView(blob.buffer);
  let at = 0;
  for (const [rows, cols] of [[inter, hidden], [inter, hidden], [hidden, inter]]) {
    const w = (rows * cols) / 2;
    for (let i = 0; i < w; i++) blob[at + i] = i < cols ? 0x77 : i < 2 * cols ? 0x99 : (((i * 37) % 15) + 9) % 16 | ((((i * 53) % 15) + 9) % 16) << 4;
    blob.fill(255, at + w, at + w + (rows * cols * 2) / BLOCK);
    for (let r = 0; r < rows; r++) v.setFloat32(at + w + (rows * cols * 2) / BLOCK + r * 4, 1e-9, true);
    at += matrixBytes(rows, cols);
  }
  const h = t.hold(blob);
  return [() => IN_MOST, () => -IN_MOST, (i: number) => ((i * 2477) % (2 * IN_MOST + 1)) - IN_MOST].map((f) => t.work(h, { q: Int16Array.from({ length: hidden }, (_, i) => f(i)), scale: 0.01 }));
}
let sure: Kernel | undefined;
/** The kernels browsers may round differently are used only where they give the plain one's numbers on the hardest inputs. */
function kernel(): Kernel {
  if (sure) return sure;
  if (!runnable().includes('dot')) return (sure = 'plain');
  const right = hardest('plain').flatMap((a) => [...a]), fits = (['dot', 'pairs'] as const).every((k) => hardest(k).flatMap((a) => [...a]).every((n, i) => n === right[i]));
  return (sure = fits ? 'dot' : 'plain');
}

/** Seats in memory, and what they answer. */
export class GlmSeats {
  readonly name: string;
  readonly vector: number;
  readonly expects: string;
  private readonly held = new Map<number, Held>();
  private readonly t: TrialSeat;

  constructor(readonly shape: GlmShape, runs: Kernel = kernel()) {
    this.name = shape.name;
    this.vector = 4 + shape.hidden * 2;
    this.expects = `${this.vector} bytes: a float32 scale and ${shape.hidden} integers of 12 bits`;
    this.t = new TrialSeat(runs, shape.hidden, shape.inter);
  }

  get seats() { return [...this.held.keys()]; }
  has(seat: number) { return this.held.has(seat); }

  /** Puts a seat in memory. Only for bytes that were checked against the chain: this doesn't. */
  sit(seat: number, bytes: Uint8Array) {
    if (bytes.length !== glmSeatBytes(this.shape)) throw new Error('not a whole seat');
    if (this.held.has(seat)) return;
    const h = this.t.hold(bytes);
    if (!this.held.size && this.t.runs !== 'plain') this.pick(h);
    this.held.set(seat, h);
  }

  /** A browser doesn't say what chip it is on, so the first seat is timed both ways and the quicker one stays. */
  private pick(h: Held) {
    const x = { q: Int16Array.from({ length: this.shape.hidden }, (_, i) => ((i * 2477) % 4095) - IN_MOST), scale: 0.001 }, took = new Map<Kernel, number>();
    for (const k of ['dot', 'pairs', 'dot', 'pairs'] as const) {
      this.t.runs = k;
      const from = performance.now();
      for (let i = 0; i < 8; i++) this.t.work(h, x);
      took.set(k, performance.now() - from);
    }
    this.t.runs = took.get('pairs')! < took.get('dot')! ? 'pairs' : 'dot';
  }

  /** One vector in, the asked seats' answers out, end to end. Null when it is not a vector a floor sends. */
  answer(seats: number[], x: Uint8Array): Uint8Array<ArrayBuffer> | null {
    const { hidden } = this.shape, one = this.vector;
    if (x.length !== one) return null;
    const v = new DataView(x.buffer, x.byteOffset, x.byteLength), scale = v.getFloat32(0, true), q = new Int16Array(hidden);
    if (!Number.isFinite(scale) || scale < 0) return null;
    for (let i = 0; i < hidden; i++) { q[i] = v.getInt16(4 + i * 2, true); if (q[i] > IN_MOST || q[i] < -IN_MOST) return null; }
    const out = new Uint8Array(seats.length * one), to = new DataView(out.buffer);
    seats.forEach((s, k) => {
      const y = this.t.work(this.held.get(s)!, { q, scale });
      let most = 0;
      for (let i = 0; i < hidden; i++) most = Math.max(most, Math.abs(y[i]));
      const step = Math.fround(most / OUT_MOST);
      to.setFloat32(k * one, step, true);
      if (step > 0) for (let i = 0; i < hidden; i++) to.setInt16(k * one + 4 + i * 2, Math.max(-OUT_MOST, Math.min(OUT_MOST, Math.round(y[i] / step))), true);
    });
    return out;
  }
}

export const loadGlm = (shape: GlmShape, o: LoadOptions): Promise<GlmSeats> => loadSeats({
  total: shape.layers * shape.experts, of: glmReadBytes(shape), sitting: new GlmSeats(shape), print: glmPrint,
  parts: (seat) => parts(shape).map(([part, rows, cols]) => ({ name: `model.layers.${shape.first + Math.floor(seat / shape.experts)}.mlp.experts.${seat % shape.experts}.${part}.weight`, rows, cols })),
  pack: (raw) => {
    const out = new Uint8Array(glmSeatBytes(shape));
    let at = 0;
    parts(shape).forEach(([, rows, cols], i) => { const m = packMatrix(widen(raw[i]), rows, cols); out.set(m, at); at += m.length; });
    return out;
  },
}, o);
