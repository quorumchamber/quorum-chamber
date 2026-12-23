// Did a new model keep the old one's experts in their places? Each layer has a table with one row an expert, which decides who
// is called. For every row of the old table this finds the closest row of the new one.
import { cosine } from '../src/glm/trial.ts';

export type Kin = { own: Float32Array; best: Int32Array; other: Float32Array };

/** For each old row: cosine with the new row of the same number, which new row is closest, and the closest one that isn't its own. */
export function kin(old: Float32Array, now: Float32Array, rows: number, cols: number): Kin {
  const unit = (m: Float32Array) => {
    const u = new Float32Array(m.length);
    for (let r = 0; r < rows; r++) {
      let s = 0;
      for (let c = 0; c < cols; c++) s += m[r * cols + c] ** 2;
      const k = 1 / Math.sqrt(s || 1);
      for (let c = 0; c < cols; c++) u[r * cols + c] = m[r * cols + c] * k;
    }
    return u;
  };
  const a = unit(old), b = unit(now), own = new Float32Array(rows), best = new Int32Array(rows), other = new Float32Array(rows).fill(-2);
  for (let i = 0; i < rows; i++) {
    const x = a.subarray(i * cols, (i + 1) * cols);
    let top = -2;
    for (let j = 0; j < rows; j++) {
      const at = j * cols;
      let s = 0;
      for (let c = 0; c < cols; c++) s += x[c] * b[at + c];
      if (j === i) own[i] = s; else if (s > other[i]) other[i] = s;
      if (s > top) { top = s; best[i] = j; }
    }
  }
  return { own, best, other };
}

export const weightsKin = (a: { g: Float32Array; u: Float32Array; d: Float32Array }, b: typeof a) => ({ g: cosine(a.g, b.g), u: cosine(a.u, b.u), d: cosine(a.d, b.d) });
