// What GLM-5.2 can have in front of it at once, as a square of 1,048,576 tokens, filled with a project folder by folder. A project that takes more gets as many squares as it needs.
import { WHOLE, type Part } from './repo.ts';
import { spectrumRgba } from './spectrum.ts';

/** The color of folder `i` of `of`: neighbours in the list stand far apart in the spectrum. */
export const tint = (i: number, of: number, a = 1) => spectrumRgba(of < 2 ? 0.5 : (i % 2 ? i + of : i) / (2 * of - 1), a);

type Pen = Pick<CanvasRenderingContext2D, 'fillRect'> & { fillStyle: string | CanvasGradient | CanvasPattern };
/** `part`: how much of the count is shown yet, 0 to 1. */
export function fillSquare(g: Pen, left: number, top: number, size: number, ps: Part[], all: number, part = 1, empty = 'rgba(154, 170, 200, 0.16)'): void {
  const tiles = Math.min(400, Math.max(1, Math.ceil(all / WHOLE - 1e-9))), side = Math.ceil(Math.sqrt(tiles)), gap = side < 2 ? 0 : size * (side < 6 ? 0.02 : 0.01), tile = (size - gap * (side - 1)) / side;
  const cells = side < 2 ? 64 : side < 3 ? 40 : side < 5 ? 24 : side < 8 ? 14 : 8, cell = tile / cells, dot = cell * 0.8, each = WHOLE / (cells * cells), upTo = all * part;
  let who = 0, past = ps[0]?.tokens ?? 0;
  for (let k = 0; k < tiles; k++) for (let c = 0; c < cells * cells; c++) {
    const at = k * WHOLE + (c + 0.5) * each; while (who < ps.length - 1 && at >= past) past += ps[++who].tokens;
    g.fillStyle = at < upTo ? tint(who, ps.length) : empty;
    g.fillRect(left + (k % side) * (tile + gap) + (c % cells) * cell, top + Math.floor(k / side) * (tile + gap) + Math.floor(c / cells) * cell, dot, dot);
  }
}

/** 48% of it, or 7.1 times as much. */
export function reach(all: number): { big: string; rest: string } {
  const x = all / WHOLE;
  return x <= 1
    ? { big: x < 0.001 ? '<0.1%' : `${x < 0.1 ? Number((x * 100).toPrecision(1)) : Math.min(100, Math.round(x * 100))}%`, rest: 'of what GLM-5.2 can read at once' }
    : { big: `${x < 1.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : Math.round(x).toLocaleString('en-US')}×`, rest: 'as much as GLM-5.2 can read at once' };
}
