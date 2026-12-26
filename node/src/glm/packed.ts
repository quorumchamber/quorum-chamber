// The floor's half of GLM-5.2 in a seat's own format, so that one ordinary server can hold all of it.
//
// Every seat is 4-bit, and the same kernel can serve the floor: 17.3B weights are 69 GB as float32 and 9.2 GB this way. Four
// bits lose more on attention than on an expert, whose error is one eighth of a sum, so a matrix may be packed twice: once
// itself, and once what the first packing missed. Two passes through the same kernel, twice the bytes, and what is left of
// the error is about a tenth. Where the kernel is compiled for the chip those same bytes are spent on eight bits at once, which
// says as much and takes less than half the work (glm/pack8.ts).
//
// Packing 17.3B weights twice takes one core a quarter of an hour, so every thread packs its own rows, and with a folder it happens once: each matrix is written there with its hash and read back
// on the next start. A folder belongs to one published model.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { quantBatch } from '../real/arena.ts';
import { keepsTable } from './delta.ts';
import { FloorThreads } from './floor-threads.ts';
import { GLM_FLOOR, HEAD_STEP, type FloorShape, type Mat, type Mats, type Source } from './floor.ts';
import { keptBytes, type Kept } from './pack8.ts';
import { BLOCK } from './q4.ts';
import { keepsIndex } from './seek.ts';
import { TOGETHER } from './shared.ts';

export type PackedOptions = { passes?: Kept; dir?: string; shape?: FloorShape; threads?: FloorThreads; onMatrix?: (name: string, from: 'disk' | 'model') => void };

const HASH = 32;
/** The kernel reads whole blocks of 64. All of GLM-5.2's matrices already are; a smaller model's are padded with zeros. */
const whole = (cols: number) => Math.ceil(cols / BLOCK) * BLOCK;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

/** A matrix with its rows padded to whole blocks. */
function padded(w: Float32Array, rows: number, cols: number): Float32Array {
  const wide = whole(cols), out = new Float32Array(rows * wide);
  for (let r = 0; r < rows; r++) out.set(w.subarray(r * cols, (r + 1) * cols), r * wide);
  return out;
}

/** The bytes a model's floor takes, leaving out the gates and the word table, which stay as published. */
export function floorBytes(s: FloorShape = GLM_FLOOR, passes: Kept = 2): number {
  const q = s.nope + s.rope, m = (rows: number, cols: number) => keptBytes(rows, whole(cols), passes), own = (inter: number) => 2 * m(inter, s.hidden) + m(s.hidden, inter);
  const attention = m(s.qRank, s.hidden) + m(s.heads * q, s.qRank) + m(s.kvRank + s.rope, s.hidden) + s.heads * (m(s.kvRank, s.nope) + m(s.value, s.kvRank)) + m(s.hidden, s.heads * s.value);
  const n = s.heads * (s.delta?.head ?? 0), table = 5 * m(n, s.hidden) + m(s.hidden, n), tables = Array.from({ length: s.layers }, (_, l) => keepsTable(s, l)).filter(Boolean).length;
  const { heads = 0, head = 0 } = s.index ?? {}, seek = head && Array.from({ length: s.layers }, (_, l) => keepsIndex(s, l)).filter(Boolean).length * (m(heads * head, s.qRank) + m(head, s.hidden));
  return (seek + (s.layers - tables) * attention + tables * table + s.dense * own(s.wide) + (s.layers - s.dense) * own(s.inter) + m(s.vocab, s.hidden));
}

/** The longest row or column any of the floor's matrices has here. */
export const widest = (s: FloorShape = GLM_FLOOR) => whole(Math.max(s.hidden, s.wide, s.inter, HEAD_STEP, s.heads * Math.max(s.nope + s.rope, s.value)));

/** Gives the floor its matrices packed, from the folder when they are there and from the model when they are not. */
export function packed(from: Source, { passes = 2, dir, shape: s = GLM_FLOOR, threads, onMatrix }: PackedOptions = {}): Mats {
  const on = threads ?? FloorThreads.alone(widest(s));
  const onDisk = (file: string, bytes: number): Buffer | null => {
    try {
      const all = readFileSync(file), blob = all.subarray(0, -HASH);
      return blob.length === bytes && sha(blob).equals(all.subarray(-HASH)) ? blob : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  };
  return async (name, rows, cols, a = 0, b = rows, read = () => from.rows(name, a, b, rows, cols)): Promise<Mat> => {
    const n = b - a, wide = whole(cols), all = keptBytes(n, wide, passes), copies = passes === 'bytes' ? 1 : passes, one = all / copies, file = dir && join(dir, `${name}.${a}-${b}.x${passes}`);
    let blob = file ? onDisk(file, all) : null;
    onMatrix?.(name, blob ? 'disk' : 'model');
    if (!blob) {
      const w = await read();
      blob = on.pack(wide === cols ? w : padded(w, n, cols), n, wide, passes);
      if (file) {
        mkdirSync(dir!, { recursive: true });
        writeFileSync(`${file}.part`, Buffer.concat([blob, sha(blob)]));
        renameSync(`${file}.part`, file);
      }
    }
    const times = on.place(Array.from({ length: copies }, (_, p) => blob.subarray(p * one, (p + 1) * one)), n, wide, passes === 'bytes');
    const full = (x: Float64Array) => {
      if (x.length !== cols) throw new Error(`${name} takes ${cols} values, got ${x.length}`);
      if (wide === cols) return x;
      const v = new Float64Array(wide);
      v.set(x);
      return v;
    };
    const many = (xs: Float64Array[]) => {
      const out: Float64Array[] = [];
      for (let k = 0; k < xs.length; k += TOGETHER) {
        const some = xs.slice(k, k + TOGETHER), all = times(quantBatch(some.map(full), wide));
        if (some.length === 1) out.push(all); else some.forEach((_, i) => out.push(all.subarray(i * n, (i + 1) * n)));
      }
      return out;
    };
    return { times: (x) => many([x])[0], many, lies: on.job && wide === cols ? { on, at: times.lies, rows: n, cols } : undefined };
  };
}
