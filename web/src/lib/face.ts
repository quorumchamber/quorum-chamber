// A seat's face. Its fingerprint is 256 bits, and there are 256 places here, eight rows of a half circle around the floor,
// like the chamber itself. A place is lit where the bit is 1, so no two seats look alike and anybody can draw it again.
import { spectrumRgba } from './spectrum.ts';

const ROWS = [18, 22, 26, 30, 34, 38, 42, 46], INNER = 5.6, STEP = 1.08, OUTER = INNER + STEP * (ROWS.length - 1);
/** How big a place is, with half the width of the face as 1. */
export const PLACE = 0.46 / OUTER, FLOOR = 0.9 / OUTER;
/** Where the 256 places are, from the inner row out and from left to right: the middle of the floor is 0, 0 and up is negative. */
export const PLACES = ROWS.flatMap((n, k) => Array.from({ length: n }, (_, i) => {
  const t = i / (n - 1), a = Math.PI * (1 - t), r = (INNER + STEP * k) / OUTER;
  return { x: r * Math.cos(a), y: -r * Math.sin(a), t };
}));

/** Which places are lit, for a fingerprint in hex: the first byte first, and its highest bit first. */
export const litBy = (print: string): boolean[] => Array.from({ length: 256 }, (_, i) => ((parseInt(print[i >> 2], 16) >> (3 - (i & 3))) & 1) === 1);

/** The six corners of a place, as points of a polygon. */
export const corners = (x: number, y: number, size: number): [number, number][] => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 180) * (30 + 60 * i);
  return [x + size * Math.cos(a), y + size * Math.sin(a)];
});

type Pen = Pick<CanvasRenderingContext2D, 'fillStyle' | 'beginPath' | 'lineTo' | 'fill'>;
export type Ink = { dim: string; floor: string };
export const ON_DARK: Ink = { dim: 'rgba(206, 224, 255, 0.11)', floor: '#edf1f7' };

/** Draws the face with the middle of its floor at cx, cy. */
export function drawFace(g: Pen, print: string, cx: number, cy: number, half: number, ink: Ink = ON_DARK): void {
  const lit = litBy(print), hex = (x: number, y: number, size: number, color: string) => {
    g.fillStyle = color; g.beginPath();
    for (const [px, py] of corners(cx + x * half, cy + y * half, size * half)) g.lineTo(px, py);
    g.fill();
  };
  PLACES.forEach((p, i) => hex(p.x, p.y, lit[i] ? PLACE : PLACE * 0.72, lit[i] ? spectrumRgba(p.t) : ink.dim));
  hex(0, 0, FLOOR, ink.floor);
}
