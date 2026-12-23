'use client';

import { useCallback, useEffect, useRef } from 'react';
import { orbitHit, orbitXY, type Orbit } from '@/lib/hemi';
import type { Side } from './Atlas';
import s from './Atlas.module.css';

/** `room`: the largest radius a dot can have before it touches its neighbor. */
export type Dot = (id: number, room: number) => { r: number; color: string };
type Props = Pick<Side, 'seat' | 'choose'> & { rings: number; per: number; dot: Dot; label: string };

const geo = (w: number, h: number, rings: number, perRing: number): Orbit => {
  const r1 = Math.min(w, h) * 0.47;
  return { cx: w / 2, cy: h / 2, r0: r1 * 0.42, r1, rings, perRing };
};

/** A small model's seats as an atlas: a ring for each layer, from the middle out. */
export function AtlasRing({ rings, per, seat, choose, dot, label }: Props) {
  const cv = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const rect = c.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    const ctx = c.getContext('2d')!, g = geo(rect.width, rect.height, rings, per), gap = (g.r1 - g.r0) / (rings - 1);
    const room = Math.min(gap, (2 * Math.PI * g.r0) / per) * 0.46;
    const disc = (id: number, r: number, color: string) => {
      const [x, y] = orbitXY(g, Math.floor(id / per), id % per);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      return [x, y] as const;
    };
    ctx.scale(dpr, dpr);
    ctx.strokeStyle = 'rgba(232, 238, 246, 0.06)';
    for (let ring = 0; ring < rings; ring++) {
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, g.r0 + gap * ring, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let id = 0; id < rings * per; id++) { const d = dot(id, room); disc(id, d.r, d.color); }
    if (seat === null || seat >= rings * per) return;
    const [x, y] = disc(seat, Math.max(5, dot(seat, room).r * 1.5), '#ffffff');
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.beginPath();
    ctx.moveTo(g.cx, g.cy);
    ctx.lineTo(x, y);
    ctx.stroke();
  }, [rings, per, seat, dot]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [draw]);

  const pick = (hold: boolean) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(), id = orbitHit(geo(rect.width, rect.height, rings, per), e.clientX - rect.left, e.clientY - rect.top);
    if (id !== null) choose(id, hold);
  };
  return <canvas ref={cv} className={s.canvas} onPointerMove={pick(false)} onPointerDown={pick(true)} role="img" aria-label={label} />;
}
