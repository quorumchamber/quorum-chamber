// Four bits a weight, in blocks of 64: how a matrix of GLM-5.2 becomes the bytes a seat stores and serves. A seat's
// fingerprint is taken of these bytes, so they come out the same on every machine. Nothing here belongs to Node: the site
// carries this file as it is and packs real experts in the reader's browser.
export const BLOCK = 64;
const W4 = 7;
const S16 = 65535;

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

/** Quantise a row-major matrix to the bytes a seat stores and serves. Same input, same bytes, and each row's depend on that row alone. */
export function packMatrix(src: ArrayLike<number>, rows: number, cols: number, fit = true): Uint8Array {
  if (src.length !== rows * cols) throw new Error(`matrix is ${src.length} values, expected ${rows}x${cols}`);
  if (cols % BLOCK !== 0) throw new Error(`columns must be a multiple of ${BLOCK}`);
  const out = new Uint8Array(matrixBytes(rows, cols));
  const blocks = cols / BLOCK, sAt = (rows * cols) / 2, uAt = sAt + rows * blocks * 2;
  const view = new DataView(out.buffer);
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
