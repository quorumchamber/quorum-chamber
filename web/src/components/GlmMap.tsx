'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { callsByWord, run, wholeWords } from '@/lib/glmSeats';
import { orbitHit, orbitXY, type Orbit } from '@/lib/hemi';
import { reducedMotion } from '@/lib/seen';
import { spectrumRgba } from '@/lib/spectrum';
import s from './Atlas.module.css';

const WORD_MS = 1100, TAIL_MS = 900, TOP = GLM.topK, WORDS = run.words.length;
const geo = (w: number, h: number): Orbit => {
  const r1 = Math.min(w, h) * 0.47;
  return { cx: w / 2, cy: h / 2, r0: r1 * 0.3, r1, rings: GLM.sparse, perRing: GLM.experts };
};
export const wordHue = (w: number, a = 1) => spectrumRgba(w / (WORDS - 1), a);

/** All 19,200 seats, with the ones GLM-5.2 called for a real sentence lighting up from the first layer outwards. */
export function GlmMap({ seat, onSeat, play }: { seat: number | null; onSeat: (id: number, hold: boolean) => void; play: number }) {
  const cv = useRef<HTMLCanvasElement>(null), base = useRef<HTMLCanvasElement | null>(null), at = useRef(Infinity), chosen = useRef(seat);
  const calls = useMemo(callsByWord, []);
  const [now, setNow] = useState(WORDS);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const box = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
    if (!W || !H) return;
    const g = geo(box.width, box.height), dot = Math.max(0.55, Math.min(1.3, g.r1 / 330));
    if (c.width !== W || c.height !== H || !base.current) {
      c.width = W; c.height = H;
      const b = base.current = document.createElement('canvas');
      b.width = W; b.height = H;
      const q = b.getContext('2d')!;
      q.scale(dpr, dpr);
      q.fillStyle = 'rgba(206, 224, 255, 0.17)';
      for (let id = 0; id < GLM.seats; id++) { const [x, y] = orbitXY(g, Math.floor(id / GLM.experts), id % GLM.experts); q.beginPath(); q.arc(x, y, dot, 0, Math.PI * 2); q.fill(); }
    }
    const ctx = c.getContext('2d')!, t = at.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(base.current!, 0, 0);
    ctx.scale(dpr, dpr);
    const word = Math.min(WORDS, Math.floor(t / WORD_MS)), rest = word === WORDS ? Math.min(1, (t - WORDS * WORD_MS) / TAIL_MS) : 0;
    for (let w = 0; w <= Math.min(word, WORDS - 1); w++) {
      const live = w === word, front = live ? ((t % WORD_MS) / (WORD_MS * 0.82)) * GLM.sparse : GLM.sparse;
      ctx.fillStyle = wordHue(w, live ? 1 : 0.3 + 0.62 * rest);
      const r = dot * (live ? 2.3 : 1.25 + 0.35 * rest);
      for (let i = 0; i < calls[w].length && i / TOP < front; i++) {
        const id = calls[w][i], [x, y] = orbitXY(g, Math.floor(id / GLM.experts), id % GLM.experts);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (chosen.current !== null) {
      const id = chosen.current, ring = Math.floor(id / GLM.experts), [x, y] = orbitXY(g, ring, id % GLM.experts), [ox, oy] = orbitXY({ ...g, r0: g.r1 + 8, r1: g.r1 + 8 }, 0, id % GLM.experts);
      ctx.strokeStyle = 'rgba(237, 241, 247, 0.34)';
      ctx.beginPath(); ctx.arc(g.cx, g.cy, Math.hypot(x - g.cx, y - g.cy), 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ox, oy); ctx.stroke();
      ctx.fillStyle = '#edf1f7';
      ctx.beginPath(); ctx.arc(x, y, Math.max(4, dot * 3.4), 0, Math.PI * 2); ctx.fill();
    }
  }, [calls]);

  useEffect(() => { chosen.current = seat; draw(); }, [seat, draw]);

  useEffect(() => {
    const watch = new ResizeObserver(draw);
    if (cv.current) watch.observe(cv.current);
    return () => watch.disconnect();
  }, [draw]);

  useEffect(() => {
    if (!play || reducedMotion()) return;
    let frame = 0, from = 0;
    const step = (ms: number) => {
      from ||= ms;
      at.current = ms - from;
      setNow(Math.min(WORDS, Math.floor(at.current / WORD_MS)));
      draw();
      if (at.current < WORDS * WORD_MS + TAIL_MS) frame = requestAnimationFrame(step);
      else at.current = Infinity;
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); at.current = Infinity; setNow(WORDS); };
  }, [play, draw]);

  const pick = (hold: boolean) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), id = orbitHit(geo(box.width, box.height), e.clientX - box.left, e.clientY - box.top);
    if (id !== null) onSeat(id, hold);
  };

  return (
    <div className={s.map}>
      <canvas ref={cv} className={s.canvas} onPointerMove={pick(false)} onPointerDown={pick(true)} role="img"
        aria-label={`All 19,200 seats of GLM-5.2 on 75 rings, one ring a layer. The seats it called while reading “${run.words.join('')}” are lit.`} />
      <span className={s.word} style={{ color: now < WORDS ? wordHue(now) : undefined }} aria-hidden="true">{now < WORDS ? wholeWords[now] : run.seats.word.trim()}</span>
    </div>
  );
}
