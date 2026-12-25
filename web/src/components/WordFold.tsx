'use client';

import { useCallback, useEffect, useRef } from 'react';
import { SEATS } from '@/lib/wordtrace';
import { spectrum } from '@/lib/spectrum';
import s from './WordTrace.module.css';

const ROWS = Math.log2(SEATS) + 1, TOP = 26, FAN = 108, FOOT = 18, TAKES = 1500;
const mix = (t: number, white: number, a: number) => { const [r, g, b] = spectrum(t).map((v) => Math.round(v + (255 - v) * white)); return `rgba(${r}, ${g}, ${b}, ${a})`; };
const ease = (t: number) => 1 - (1 - t) ** 3;

/** A word, the seats called for it, and the ten folds from their fingerprints to one number, drawn from the top down. */
export function WordFold({ word, seats, play, label }: { word: string; seats: number[]; /** false: draw it finished, for words that arrive ten a second */ play: boolean; label: string }) {
  const cv = useRef<HTMLCanvasElement>(null), base = useRef<HTMLCanvasElement | null>(null), frame = useRef(0), at = useRef(1), now = useRef({ word, seats });
  now.current = { word, seats };

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const { width: w, height: h } = c.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (!W || !H) return;
    const wide = w > 760, side = wide ? 64 : 4, room = w - 2 * side, y = (row: number) => FAN + ((h - FAN - FOOT) * row) / (ROWS - 1);
    const x = (row: number, i: number) => { const n = SEATS >> row; return w / 2 + ((i + 0.5) / n - 0.5) * room * (1 - row / (ROWS - 1)) ** 1.25; };
    const down = (g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) => { const m = (y0 + y1) / 2; g.moveTo(x0, y0); g.bezierCurveTo(x0, m, x1, m, x1, y1); };
    if (!base.current || base.current.width !== W || base.current.height !== H) {
      const b = (base.current = document.createElement('canvas')), g = b.getContext('2d')!;
      b.width = W; b.height = H; g.scale(dpr, dpr);
      for (let row = 0; row < ROWS - 1; row++) {
        g.strokeStyle = `rgba(206, 224, 255, ${0.05 + 0.012 * row})`; g.lineWidth = 0.6 + row * 0.06;
        g.beginPath();
        for (let i = 0; i < SEATS >> row; i++) down(g, x(row, i), y(row), x(row + 1, i >> 1), y(row + 1));
        g.stroke();
      }
      g.font = `500 12px ${getComputedStyle(c).getPropertyValue('--mono') || 'monospace'}`; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(123, 133, 150, 0.95)';
      if (wide) for (let row = 0; row < ROWS; row++) g.fillText((SEATS >> row).toLocaleString('en-US'), w, y(row));
    }
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d')!, { word: said, seats: lit } = now.current, t = at.current * (ROWS + 1);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.drawImage(base.current, 0, 0); g.scale(dpr, dpr);
    g.lineCap = 'round';
    // From the word to its seats.
    const fan = ease(Math.min(1, t / 1.6)), from = TOP + 14;
    for (const seat of lit) {
      const x0 = w / 2, x1 = x(0, seat), y1 = y(0) - 5, k = seat / (SEATS - 1);
      g.save(); g.beginPath(); g.rect(0, from, w, (y1 - from) * fan); g.clip();
      g.strokeStyle = mix(k, 0, 0.36); g.lineWidth = 0.9; g.beginPath(); down(g, x0, from, x1, y1); g.stroke(); g.restore();
    }
    if (fan >= 1) for (const seat of lit) { g.fillStyle = mix(seat / (SEATS - 1), 0.25, 1); g.beginPath(); g.arc(x(0, seat), y(0), wide ? 2.4 : 1.7, 0, 7); g.fill(); }
    // And down, row by row. Two seats next to each other share their way from there on.
    let row = 0, here = lit;
    for (; row < ROWS - 1; row++) {
      const p = Math.min(1, Math.max(0, t - 1.6 - row * 0.94)), n = SEATS >> row;
      if (!p) break;
      const y0 = y(row), y1 = y(row + 1), white = (row / (ROWS - 1)) ** 2 * 0.7;
      g.save(); g.beginPath(); g.rect(0, y0, w, (y1 - y0) * p); g.clip();
      g.lineWidth = 1 + row * 0.24;
      for (const i of here) { g.strokeStyle = mix(n > 1 ? i / (n - 1) : 0.5, white, 0.62 + row * 0.035); g.beginPath(); down(g, x(row, i), y0, x(row + 1, i >> 1), y1); g.stroke(); }
      g.restore();
      here = [...new Set(here.map((i) => i >> 1))];
      if (p === 1 && row + 1 < ROWS - 1) for (const i of here) { g.fillStyle = mix(i / ((n >> 1) - 1), white + 0.15, 0.9); g.beginPath(); g.arc(x(row + 1, i), y(row + 1), 1.5 + row * 0.16, 0, 7); g.fill(); }
    }
    const landed = Math.min(1, Math.max(0, (t - 1.6 - (ROWS - 1) * 0.94) * 2.2 + 1));
    if (landed > 0 && lit.length) {
      g.fillStyle = `rgba(255, 255, 255, ${0.16 * landed})`; g.beginPath(); g.arc(w / 2, y(ROWS - 1), 7 + 8 * landed, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, y(ROWS - 1), 5.5 * landed, 0, 7); g.fill();
    }
    g.font = `500 ${wide ? 26 : 22}px ${getComputedStyle(c).fontFamily}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#edf1f7';
    g.fillText(said, w / 2, TOP - 4, w - 24);
  }, []);

  useEffect(() => {
    cancelAnimationFrame(frame.current);
    if (!play || matchMedia('(prefers-reduced-motion: reduce)').matches) { at.current = 1; draw(); return; }
    const t0 = performance.now();
    const go = (t: number) => { at.current = Math.min(1, Math.max(0, (t - t0) / TAKES)); draw(); if (at.current < 1) frame.current = requestAnimationFrame(go); };
    frame.current = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame.current);
  }, [word, seats, play, draw]);

  useEffect(() => {
    const ro = new ResizeObserver(() => draw());
    if (cv.current) ro.observe(cv.current);
    void document.fonts?.ready.then(() => { base.current = null; draw(); });
    return () => ro.disconnect();
  }, [draw]);

  return <canvas ref={cv} className={s.fold} role="img" aria-label={label} />;
}
