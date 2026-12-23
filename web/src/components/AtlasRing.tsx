'use client';

import { useCallback, useEffect, useRef } from 'react';
import { orbitHit } from '@/lib/hemi';
import { disc, drawRing, orbit, roomOf, type Dot } from '@/lib/ring';
import type { Side } from './Atlas';
import s from './Atlas.module.css';

type Props = Pick<Side, 'seat' | 'choose'> & { rings: number; per: number; dot: Dot; label: string };

const geo = (w: number, h: number, rings: number, per: number) => orbit(w / 2, h / 2, Math.min(w, h) * 0.47, rings, per);

/** A small model's seats as an atlas: a ring for each layer, from the middle out. */
export function AtlasRing({ rings, per, seat, choose, dot, label }: Props) {
  const cv = useRef<HTMLCanvasElement>(null), base = useRef<{ c: HTMLCanvasElement; dot: Dot } | null>(null);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const rect = c.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.round(rect.width * dpr), H = Math.round(rect.height * dpr), g = geo(rect.width, rect.height, rings, per);
    if (!W || !H) return;
    if (base.current?.dot !== dot || base.current.c.width !== W || base.current.c.height !== H) {
      const b = document.createElement('canvas');
      b.width = W; b.height = H;
      const under = b.getContext('2d')!;
      under.scale(dpr, dpr);
      drawRing(under, g, dot);
      base.current = { c: b, dot };
    }
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(base.current.c, 0, 0);
    ctx.scale(dpr, dpr);
    if (seat === null || seat >= rings * per) return;
    const [x, y] = disc(ctx, g, seat, Math.max(5, dot(seat, roomOf(g)).r * 1.5), '#ffffff');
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
