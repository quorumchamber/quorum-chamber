// A byte a weight, for the floor's own matrices where the kernel is compiled for the chip (src/native.ts). They used to be packed
// twice at four bits, once themselves and once what the first packing missed: the same bytes, but every number unpacked, multiplied
// and scaled two times. This says as much in one go: 127 steps either way, 256 weights to a scale. The sums are exact integers here too.
import type { QBatch } from '../real/arena.ts';
import { BLOCK, matrixBytes, packPasses, type Passes } from './q4.ts';

/** How a matrix of the floor is kept: 4 bits in one or two passes, or a byte a weight. */
export type Kept = Passes | 'bytes';

const WHOLE = 256, W8 = 127, S16 = 65535;
/** The order the kernel reads a block of inputs in, sixteen at a time: that of the 4-bit weights, so both kinds take the same inputs. */
const ORDER = [0, 32, 16, 48];
const scalesOf = (cols: number) => Math.ceil(cols / WHOLE);

/** Bytes of one matrix, all its passes together. */
export const keptBytes = (rows: number, cols: number, kept: Kept) => (kept === 'bytes' ? rows * (cols + scalesOf(cols) * 2 + 4) : kept * matrixBytes(rows, cols));

/** Where rows a up to b are in one packed copy: their weights, their scales, their units. */
export function rowsOf(blob: Uint8Array, rows: number, cols: number, a: number, b: number, bytes: boolean): Uint8Array[] {
  const line = bytes ? cols : cols / 2, scales = bytes ? scalesOf(cols) * 2 : (cols / BLOCK) * 2, sAt = rows * line, uAt = sAt + rows * scales;
  return [blob.subarray(a * line, b * line), blob.subarray(sAt + a * scales, sAt + b * scales), blob.subarray(uAt + a * 4, uAt + b * 4)];
}

export function packBytes(w: Float32Array, rows: number, cols: number): Buffer {
  if (w.length !== rows * cols || cols % BLOCK) throw new Error(`a matrix of ${rows} rows of whole blocks of ${BLOCK}, not ${w.length} values in ${cols} columns`);
  const out = Buffer.alloc(keptBytes(rows, cols, 'bytes')), n = scalesOf(cols), sAt = rows * cols, uAt = sAt + rows * n * 2, tops = new Float64Array(n);
  for (let r = 0; r < rows; r++) {
    const row = r * cols;
    let most = 0;
    for (let b = 0; b < n; b++) {
      let top = 0;
      for (let c = b * WHOLE, end = Math.min(cols, c + WHOLE); c < end; c++) { const v = Math.abs(w[row + c]); if (v > top || v !== v) top = v; }
      if (!Number.isFinite(top)) throw new Error(`row ${r} has a weight that is not a number`);
      tops[b] = top / W8;
      if (tops[b] > most) most = tops[b];
    }
    const unit = Math.fround(most / S16);
    out.writeFloatLE(unit, uAt + r * 4);
    if (unit === 0) continue;
    for (let b = 0; b < n; b++) {
      const scale = Math.min(S16, Math.round(tops[b] / unit));
      out.writeUInt16LE(scale, sAt + (r * n + b) * 2);
      if (scale === 0) continue;
      const by = 1 / (scale * unit);
      for (let c = b * WHOLE, end = Math.min(cols, c + WHOLE); c < end; c += BLOCK) for (let q = 0; q < 4; q++) for (let i = 0; i < 16; i++) {
        const v = Math.round(w[row + c + ORDER[q] + i] * by);
        out[row + c + q * 16 + i] = v > W8 ? W8 : v < -W8 ? -W8 : v;
      }
    }
  }
  return out;
}

/** A matrix the way it is to be kept, its passes end to end. */
export const packKept = (w: Float32Array, rows: number, cols: number, kept: Kept): Buffer => (kept === 'bytes' ? packBytes(w, rows, cols) : packPasses(w, rows, cols, kept));

/** The weights a matrix with a byte a weight stands for. */
export function unpackBytes(blob: Uint8Array, rows: number, cols: number): Float32Array {
  const v = new DataView(blob.buffer, blob.byteOffset, blob.length), n = scalesOf(cols), sAt = rows * cols, out = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    out[r * cols + (c - (c % BLOCK)) + ORDER[(c % BLOCK) >> 4] + (c & 15)] = v.getInt8(r * cols + c) * v.getUint16(sAt + (r * n + Math.floor(c / WHOLE)) * 2, true) * v.getFloat32(sAt + rows * n * 2 + r * 4, true);
  return out;
}

/** The kernel's sums in plain JavaScript, [vector][row], of rows whose weights and scales these are: what it is tested against, and what a machine without a compiler could fall back on. */
export function bytesJs(w: Uint8Array, s: Uint8Array, rows: number, cols: number, q: QBatch['q'], t: number): Float64Array {
  const n = scalesOf(cols), out = new Float64Array(t * rows);
  for (let k = 0; k < t; k++) for (let r = 0; r < rows; r++) {
    let all = 0;
    for (let b = 0; b < n; b++) {
      let sum = 0;
      for (let c = b * WHOLE, end = Math.min(cols, c + WHOLE); c < end; c++) { const v = w[r * cols + c]; sum += (v > 127 ? v - 256 : v) * q[k * cols + (c - (c % BLOCK)) + ORDER[(c % BLOCK) >> 4] + (c & 15)]; }
      all += sum * (s[(r * n + b) * 2] | (s[(r * n + b) * 2 + 1] << 8));
    }
    out[k * rows + r] = all;
  }
  return out;
}
