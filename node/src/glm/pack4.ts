// Four bits a weight, in blocks of 64: how a matrix of GLM-5.2 becomes the bytes a seat stores and serves. A seat's
// fingerprint is taken of these bytes, so they come out the same on every machine. Nothing here belongs to Node: the site
// carries this file as it is and packs real experts in the reader's browser.
import { PACK4_WASM } from './pack4.wasm.ts';

export const BLOCK = 64;
const W4 = 7;
const S16 = 65535;
// Where pack4.wat's one page keeps a row: scratch first, then the blocks' scales, the row itself and its packed half-bytes.
const MOST = 128, TOPS = 512, SCALES = TOPS + MOST * 8, IN = SCALES + MOST * 2 + 256, OUT = IN + MOST * BLOCK * 4;

/** Bytes of one matrix: half a byte a weight, two bytes a block, four bytes a row. */
export const matrixBytes = (rows: number, cols: number) => (rows * cols) / 2 + (rows * cols * 2) / BLOCK + rows * 4;

/**
 * The block scale that loses the least. Dividing by the largest weight wastes the four bits on one outlier, so try letting
 * the largest few clip and keep the scale whose least-squares fit explains the most of the block.
 */
const size = new Float64Array(BLOCK);
function fitScale(src: ArrayLike<number>, o: number, top: number): number {
  let best = 0, scale = top / W4;
  for (let c = 0; c < BLOCK; c++) size[c] = Math.abs(src[o + c]);
  for (let reach = W4; reach <= 12; reach += 0.5) {
    const inv = reach / top;
    let wq = 0, qq = 0;
    for (let c = 0; c < BLOCK; c++) {
      const w = size[c], n = (w * inv + 0.5) | 0, q = n > W4 ? W4 : n;
      wq += w * q;
      qq += q * q;
    }
    if (wq * wq > best * qq) { best = (wq * wq) / qq; scale = wq / qq; }
  }
  return scale;
}

type Quick = { mem: WebAssembly.Memory; fit: (src: number, blocks: number, tops: number) => void; put: (src: number, blocks: number, scales: number, unit: number, out: number) => void };
let quick: Quick | null | undefined;
/** pack4.wat, where the machine can run it. */
function wasm(): Quick | null {
  if (quick !== undefined) return quick;
  try {
    const bytes = Uint8Array.from(atob(PACK4_WASM), (c) => c.charCodeAt(0));
    quick = WebAssembly.validate(bytes) ? new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Quick : null;
  } catch { quick = null; }
  return quick;
}

/**
 * Quantise a row-major matrix to the bytes a seat stores and serves. Same input, same bytes, and each row's depend on that
 * row alone. Float32 weights go through pack4.wat, six times as fast and to the same bytes; `plain` keeps to the code below.
 */
export function packMatrix(src: ArrayLike<number>, rows: number, cols: number, fit = true, plain = false): Uint8Array {
  if (src.length !== rows * cols) throw new Error(`matrix is ${src.length} values, expected ${rows}x${cols}`);
  if (cols % BLOCK !== 0) throw new Error(`columns must be a multiple of ${BLOCK}`);
  const out = new Uint8Array(matrixBytes(rows, cols));
  const blocks = cols / BLOCK, sAt = (rows * cols) / 2, uAt = sAt + rows * blocks * 2;
  const view = new DataView(out.buffer);
  const w = fit && !plain && blocks <= MOST && src instanceof Float32Array ? wasm() : null;
  if (w) {
    const room = new Float32Array(w.mem.buffer, IN, cols), tops = new Float64Array(w.mem.buffer, TOPS, blocks), scales = new Uint16Array(w.mem.buffer, SCALES, blocks);
    const packed = new Uint8Array(w.mem.buffer, OUT, cols / 2), row = new Uint8Array(w.mem.buffer, SCALES, blocks * 2);
    for (let r = 0; r < rows; r++) {
      room.set((src as Float32Array).subarray(r * cols, (r + 1) * cols));
      w.fit(IN, blocks, TOPS);
      let m = 0;
      for (let b = 0; b < blocks; b++) m = Math.max(m, tops[b]);
      if (!Number.isFinite(m)) throw new Error(`row ${r} has a weight that is not a number`);
      const unit = Math.fround(m / S16);
      view.setFloat32(uAt + r * 4, unit, true);
      if (unit === 0) continue;
      for (let b = 0; b < blocks; b++) scales[b] = Math.min(S16, Math.round(tops[b] / unit));
      out.set(row, sAt + r * blocks * 2);
      w.put(IN, blocks, SCALES, unit, OUT);
      out.set(packed, (r * cols) / 2);
    }
    return out;
  }
  const top = new Float64Array(blocks);
  for (let r = 0; r < rows; r++) {
    let m = 0;
    for (let b = 0; b < blocks; b++) {
      let t = 0;
      for (let c = 0, o = r * cols + b * BLOCK; c < BLOCK; c++) t = Math.max(t, Math.abs(src[o + c]));
      if (!Number.isFinite(t)) throw new Error(`row ${r} has a weight that is not a number`);
      top[b] = t === 0 ? 0 : fit ? fitScale(src, r * cols + b * BLOCK, t) : t / W4;
      m = Math.max(m, top[b]);
    }
    const unit = Math.fround(m / S16);
    view.setFloat32(uAt + r * 4, unit, true);
    if (unit === 0) continue;
    for (let b = 0; b < blocks; b++) {
      const s = Math.min(S16, Math.round(top[b] / unit));
      view.setUint16(sAt + (r * blocks + b) * 2, s, true);
      if (s === 0) continue;
      const o = r * cols + b * BLOCK, at = o / 2;
      for (let c = 0; c < BLOCK; c++) {
        const v = Math.max(-W4, Math.min(W4, Math.round(src[o + c] / (s * unit)))) & 15;
        out[at + (c >> 5) * 16 + (c & 15)] |= c & 16 ? v << 4 : v;
      }
    }
  }
  return out;
}
