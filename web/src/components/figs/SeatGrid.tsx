'use client';

import { useEffect, useRef } from 'react';
import { reducedMotion } from '@/lib/seen';

const COLS = 256;
const ROWS = 75;
const PICK = 8;
const SWEEP = 2400;
const HOLD = 1400;
const FADE = 1300;
const STOPS: [number, number, number][] = [[154, 107, 255], [91, 124, 255], [34, 181, 236], [63, 224, 164]];

function spectrum(t: number): [number, number, number] {
  const x = Math.min(0.9999, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.floor(x), f = x - i;
  const a = STOPS[i], b = STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function pickRows(seed: number) {
  const r = rng(seed);
  return Array.from({ length: ROWS }, () => {
    const set = new Set<number>();
    while (set.size < PICK) set.add(Math.floor(r() * COLS));
    return [...set];
  });
}

export function SeatGrid({ label }: { label: string }) {
  const cv = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let w = 0, h = 0, dpr = 1;
    const size = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    };
    size();
    const base = Array.from({ length: COLS }, (_, i) => spectrum(i / (COLS - 1)));
    let pass = 0;
    let rows = pickRows(7);
    let t0 = performance.now();
    let raf = 0;
    let visible = false;

    const draw = (now: number) => {
      const cw = w / COLS, ch = h / ROWS;
      const gap = cw > 3 ? 1 : cw > 1.6 ? 0.5 : 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (let x = 0; x < COLS; x++) {
        const [r, g, b] = base[x];
        ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},0.2)`;
        for (let y = 0; y < ROWS; y++) ctx.fillRect(x * cw, y * ch, cw - gap, ch - gap);
      }
      const t = reducedMotion() ? SWEEP + 1 : now - t0;
      const front = Math.min(ROWS, (t / SWEEP) * ROWS);
      for (let y = 0; y < ROWS; y++) {
        if (y > front) break;
        const lit = (y / ROWS) * SWEEP;
        const age = reducedMotion() ? 0 : Math.max(0, t - lit);
        const a = reducedMotion() ? 0.95 : Math.max(0.28, 1 - age / FADE);
        for (const x of rows[y]) {
          const [r, g, b] = base[x];
          ctx.fillStyle = age < 160 ? `rgba(255,255,255,${a})` : `rgba(${Math.min(255, r + 90) | 0},${Math.min(255, g + 90) | 0},${Math.min(255, b + 90) | 0},${a})`;
          ctx.fillRect(x * cw - cw * 0.5, y * ch - ch * 0.2, cw * 2 - gap, ch * 1.4 - gap);
        }
      }
      if (!reducedMotion() && t > SWEEP + HOLD) {
        pass++;
        rows = pickRows(7 + pass * 101);
        t0 = now;
      }
    };

    const loop = (now: number) => {
      draw(now);
      if (visible && !reducedMotion()) raf = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      cancelAnimationFrame(raf);
      if (visible) { t0 = performance.now(); raf = requestAnimationFrame(loop); }
    }, { threshold: 0.05 });
    io.observe(c);
    const onResize = () => { size(); draw(performance.now()); };
    window.addEventListener('resize', onResize);
    draw(performance.now());
    return () => { io.disconnect(); cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };
  }, []);

  return <canvas ref={cv} role="img" aria-label={label} style={{ width: '100%', aspectRatio: `${COLS} / ${ROWS}`, display: 'block', borderRadius: 4 }} />;
}
