// A model's seats as rings, a ring for each layer from the middle out. The atlas draws one on the page, an answer's picture draws one to keep.
import { orbitXY, type Orbit } from './hemi';

/** `room`: the largest radius a dot can have before it touches its neighbor. */
export type Dot = (id: number, room: number) => { r: number; color: string };

export const orbit = (cx: number, cy: number, r1: number, rings: number, perRing: number): Orbit => ({ cx, cy, r0: r1 * 0.42, r1, rings, perRing });

export function disc(ctx: CanvasRenderingContext2D, g: Orbit, id: number, r: number, color: string): [number, number] {
  const [x, y] = orbitXY(g, Math.floor(id / g.perRing), id % g.perRing);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  return [x, y];
}

export const roomOf = (g: Orbit) => Math.min((g.r1 - g.r0) / (g.rings - 1), (2 * Math.PI * g.r0) / g.perRing) * 0.46;

export function drawRing(ctx: CanvasRenderingContext2D, g: Orbit, dot: Dot): void {
  const gap = (g.r1 - g.r0) / (g.rings - 1), room = roomOf(g);
  ctx.strokeStyle = 'rgba(232, 238, 246, 0.06)';
  for (let ring = 0; ring < g.rings; ring++) {
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, g.r0 + gap * ring, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let id = 0; id < g.rings * g.perRing; id++) { const d = dot(id, room); disc(ctx, g, id, d.r, d.color); }
}
