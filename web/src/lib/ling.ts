// One real expert of Ling-3.3-flash, made in a browser tab: 15.7 MB straight from its makers' files, which keep a weight in
// eight bits, packed to our four. An expert's six pieces lie one behind the other in one file, so it's a single read, and
// data/ling-places.ts says where each run of experts begins.
import { PLACES } from '../data/ling-places.ts';
import { packMatrix } from './pack4.ts';

export const LING_REVISION = 'dc830a57e4d00d675978946b7a48f33115a6af6c';
export const LING_REPO = `https://huggingface.co/inclusionAI/Ling-3.3-flash/resolve/${LING_REVISION}`;
export const HIDDEN = 4096, INTER = 1280, FIRST = 4, LAYERS = 68, PER = 512;
const SIDE = 128;
/** In the order the files have them. */
const PARTS = [[INTER, HIDDEN], [INTER, HIDDEN], [HIDDEN, INTER]] as const;
const scales = (rows: number, cols: number) => (rows / SIDE) * (cols / SIDE) * 4;
export const READ_BYTES = PARTS.reduce((n, [r, c]) => n + r * c + scales(r, c), 0);
/** The last eight layers cut what a neuron opens and carries off at 10 (expert_swiglu_limit_list in the model's config). */
export const limitOf = (layer: number) => (layer >= 64 ? 10 : Infinity);

/** The file an expert is in, and its first and last byte there. */
export function whereIs(layer: number, expert: number): { file: string; from: number; to: number } {
  if (!Number.isInteger(layer) || !Number.isInteger(expert) || layer < FIRST || layer >= FIRST + LAYERS || expert < 0 || expert >= PER) throw new Error(`there is no expert ${expert} in layer ${layer}`);
  const [, file, first, at] = PLACES.findLast(([l, , e]) => l === layer && e <= expert)!, from = at + (expert - first) * READ_BYTES;
  return { file: `model-${String(file).padStart(5, '0')}-of-00053.safetensors`, from, to: from + READ_BYTES - 1 };
}

/** Eight bits as the files write them: a sign, four bits of exponent and three of fraction, with no infinity and one NaN (F8_E4M3). */
export const E4M3 = Float32Array.from({ length: 256 }, (_, b) => {
  const e = (b >> 3) & 15, m = b & 7, size = e === 15 && m === 7 ? NaN : e ? 2 ** (e - 7) * (1 + m / 8) : 2 ** -6 * (m / 8);
  return b & 128 ? -size : size;
});

/** A matrix in eight bits and one scale for every 128 by 128 of it, as the numbers the model works with. */
export function open8(raw: Uint8Array, by: Float32Array, rows: number, cols: number): Float32Array {
  const out = new Float32Array(rows * cols), across = cols / SIDE;
  if (raw.length !== out.length || by.length !== (rows / SIDE) * across) throw new Error('the model file is not laid out as expected');
  for (let r = 0, i = 0; r < rows; r++) for (let b = 0, s = (r >> 7) * across; b < across; b++) for (const x = by[s + b], end = i + SIDE; i < end; i++) out[i] = E4M3[raw[i]] * x;
  return out;
}

/** An expert's published bytes as the bytes a seat would keep. `on` hears after each of its three matrices. */
export function packLing(raw: Uint8Array, on: (done: number) => void = () => {}): Uint8Array<ArrayBuffer> {
  if (raw.length !== READ_BYTES) throw new Error(`an expert is ${READ_BYTES} bytes, got ${raw.length}`);
  let at = 0;
  const parts = PARTS.map(([rows, cols], k) => {
    const w = raw.subarray(at, (at += rows * cols)), s = new Float32Array(raw.slice(at, (at += scales(rows, cols))).buffer);
    const packed = packMatrix(open8(w, s, rows, cols), rows, cols);
    on(k + 1);
    return packed;
  });
  const blob = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((to, p) => (blob.set(p, to), to + p.length), 0);
  return blob;
}
