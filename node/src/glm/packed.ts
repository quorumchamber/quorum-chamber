// The floor's half of GLM-5.2 in a seat's own format, so that one ordinary server can hold all of it.
//
// Every seat is 4-bit, and the same kernel can serve the floor: 17.3B weights are 69 GB as float32 and 9.2 GB this way. Four
// bits lose more on attention than on an expert, whose error is one eighth of a sum, so a matrix may be packed twice: once
// itself, and once what the first packing missed. Two passes through the same kernel, twice the bytes, and what is left of
// the error is about a tenth.
//
// Packing takes minutes a layer, so with a folder it happens once: each matrix is written there with its hash and read back
// on the next start. A folder belongs to one published model.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { quantBatch } from '../real/arena.ts';
import { GLM_FLOOR, HEAD_STEP, type FloorShape, type Mat, type Mats, type Source } from './floor.ts';
import { BLOCK, BLOCK_BYTES, SeatMemory, matmulQ4, matrixBytes, packMatrix, placeMatrix, unpackMatrix } from './q4.ts';

export type Passes = 1 | 2;
export type PackedOptions = { passes?: Passes; dir?: string; shape?: FloorShape; onMatrix?: (name: string, from: 'disk' | 'model') => void };

const HASH = 32;
/** The kernel reads whole blocks of 64. All of GLM-5.2's matrices already are; a smaller model's are padded with zeros. */
const whole = (cols: number) => Math.ceil(cols / BLOCK) * BLOCK;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

/** A matrix as one packed copy, or as one packed copy and one of everything it missed. */
export function packPasses(w: Float32Array, rows: number, cols: number, passes: Passes): Buffer {
  const wide = whole(cols), out: Uint8Array[] = [];
  let left = w;
  if (wide !== cols) { left = new Float32Array(rows * wide); for (let r = 0; r < rows; r++) left.set(w.subarray(r * cols, (r + 1) * cols), r * wide); }
  for (let p = 0; p < passes; p++) {
    const blob = packMatrix(left, rows, wide);
    out.push(blob);
    if (p + 1 < passes) { const had = unpackMatrix(blob, rows, wide); left = left.map((v, i) => v - had[i]); }
  }
  return Buffer.concat(out);
}

/** The bytes a model's floor takes, leaving out the gates and the word table, which stay as published. */
export function floorBytes(s: FloorShape = GLM_FLOOR, passes: Passes = 2): number {
  const q = s.nope + s.rope, m = (rows: number, cols: number) => matrixBytes(rows, whole(cols)), own = (inter: number) => 2 * m(inter, s.hidden) + m(s.hidden, inter);
  const attention = m(s.qRank, s.hidden) + m(s.heads * q, s.qRank) + m(s.kvRank + s.rope, s.hidden) + m(s.heads * (s.nope + s.value), s.kvRank) + m(s.hidden, s.heads * s.value);
  return passes * (s.layers * attention + s.dense * own(s.wide) + (s.layers - s.dense) * own(s.inter) + m(s.vocab, s.hidden));
}

/** Gives the floor its matrices packed, from the folder when they are there and from the model when they are not. */
export function packed(from: Source, { passes = 2, dir, shape: s = GLM_FLOOR, onMatrix }: PackedOptions = {}): Mats {
  const widest = Math.max(s.hidden, s.wide, s.inter, HEAD_STEP, s.heads * Math.max(s.nope + s.rope, s.nope + s.value));
  let mem: SeatMemory | null = null;
  const place = (blob: Uint8Array, rows: number, cols: number) => {
    if (!mem || mem.bytes + blob.length + 32 > BLOCK_BYTES) mem = new SeatMemory(1, { hidden: widest, inter: widest });
    return { mem, m: placeMatrix(mem, blob, rows, cols) };
  };
  const onDisk = (file: string, bytes: number): Buffer | null => {
    try {
      const all = readFileSync(file), blob = all.subarray(0, -HASH);
      return blob.length === bytes && sha(blob).equals(all.subarray(-HASH)) ? blob : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  };
  return async (name, rows, cols, a = 0, b = rows): Promise<Mat> => {
    const n = b - a, wide = whole(cols), one = matrixBytes(n, wide), file = dir && join(dir, `${name}.${a}-${b}.x${passes}`);
    let blob = file ? onDisk(file, one * passes) : null;
    onMatrix?.(name, blob ? 'disk' : 'model');
    if (!blob) {
      blob = packPasses(await from.rows(name, a, b, rows, cols), n, cols, passes);
      if (file) {
        mkdirSync(dir!, { recursive: true });
        writeFileSync(`${file}.part`, Buffer.concat([blob, sha(blob)]));
        renameSync(`${file}.part`, file);
      }
    }
    const parts = Array.from({ length: passes }, (_, p) => place(blob.subarray(p * one, (p + 1) * one), n, wide));
    return {
      times: (x) => {
        if (x.length !== cols) throw new Error(`${name} takes ${cols} values, got ${x.length}`);
        const full = wide === cols ? x : new Float64Array(wide), out = new Float64Array(n);
        if (full !== x) full.set(x);
        const q = quantBatch([full], wide);
        for (const { mem, m } of parts) matmulQ4(mem, m, q).forEach((v, i) => { out[i] += v; });
        return out;
      },
    };
  };
}
