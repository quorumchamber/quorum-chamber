// Seat positions on a hemicycle: ring 0 is the innermost (first expert layer), seats run left to right.
export type Geometry = { cx: number; cy: number; r0: number; r1: number; rings: number; perRing: number };

export function seatXY(g: Geometry, ring: number, i: number): [number, number] {
  const r = g.rings === 1 ? g.r0 : g.r0 + ((g.r1 - g.r0) * ring) / (g.rings - 1);
  const pad = 0.035;
  const a = Math.PI * (1 - pad) - (Math.PI * (1 - 2 * pad) * (i + 0.5)) / g.perRing;
  return [g.cx + r * Math.cos(a), g.cy - r * Math.sin(a)];
}

/** A small, fixed generator so the drawing is the same on every visit. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}
