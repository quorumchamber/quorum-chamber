'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { orbitHit, orbitXY, type Orbit } from '@/lib/hemi';
import { R } from '@/lib/rehearsal';
import { spectrumRgba } from '@/lib/spectrum';
import s from './Atlas.module.css';
import { Roll } from './Roll';

type Mode = 'glm' | 'toy';
type Shape = { rings: number; per: number; dense: number; seats: number };

const SHAPES: Record<Mode, Shape> = {
  glm: { rings: GLM.sparse, per: GLM.experts, dense: GLM.dense, seats: GLM.seats },
  toy: { rings: R.model.layers - R.model.dense, per: R.model.experts, dense: R.model.dense, seats: R.model.seats },
};

const geo = (w: number, h: number, sh: Shape): Orbit => {
  const r1 = Math.min(w, h) * 0.47;
  return { cx: w / 2, cy: h / 2, r0: r1 * (sh.rings > 10 ? 0.3 : 0.42), r1, rings: sh.rings, perRing: sh.per };
};

const holdersOf = (seat: number) => R.nodes.filter((n) => n.seats.includes(seat));

export function Atlas() {
  const cv = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>('glm');
  const [seat, setSeat] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const sh = SHAPES[mode];
  const maxHeat = useMemo(() => Math.max(...R.heat), []);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const g = geo(rect.width, rect.height, sh);
    const glm = mode === 'glm';
    const dot = glm ? Math.max(0.6, Math.min(1.4, g.r1 / 330)) : Math.max(4, Math.min(8, g.r1 / 40));
    if (!glm) {
      ctx.strokeStyle = 'rgba(232, 238, 246, 0.06)';
      for (let ring = 0; ring < sh.rings; ring++) {
        ctx.beginPath();
        ctx.arc(g.cx, g.cy, g.r0 + ((g.r1 - g.r0) * ring) / (sh.rings - 1), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    for (let ring = 0; ring < sh.rings; ring++) {
      for (let i = 0; i < sh.per; i++) {
        const id = ring * sh.per + i;
        const [x, y] = orbitXY(g, ring, i);
        if (glm) ctx.fillStyle = 'rgba(232, 238, 246, 0.34)';
        else {
          const heat = R.heat[id] / maxHeat;
          ctx.fillStyle = R.front.includes(id) ? '#f2b45a' : spectrumRgba(i / sh.per, 0.2 + heat * 0.8);
        }
        if (id === seat) ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, id === seat ? dot * (glm ? 4 : 1.6) : dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (seat !== null) {
      const [x, y] = orbitXY(g, Math.floor(seat / sh.per), seat % sh.per);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.beginPath();
      ctx.moveTo(g.cx, g.cy);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }, [mode, seat, sh, maxHeat]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [draw]);

  const pick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const id = orbitHit(geo(rect.width, rect.height, sh), e.clientX - rect.left, e.clientY - rect.top);
    if (id !== null) setSeat(id);
  };

  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(query.replace(/[^0-9]/g, ''));
    if (Number.isInteger(n) && n >= 0 && n < sh.seats) setSeat(n);
  };

  const layer = seat === null ? null : sh.dense + Math.floor(seat / sh.per);
  const expert = seat === null ? null : seat % sh.per;
  const holders = seat !== null && mode === 'toy' ? holdersOf(seat) : [];
  const total = holders.reduce((a, h) => a + Number(BigInt(h.holdings) / 1_000_000n), 0);

  return (
    <div className={s.atlas}>
      <div className={s.bar}>
        <div className={s.modes} role="tablist" aria-label="Chamber">
          <button role="tab" aria-selected={mode === 'glm'} className={mode === 'glm' ? s.on : ''} onClick={() => { setMode('glm'); setSeat(null); }}>GLM-5.2<span className={s.extra}> · 19,200 seats</span></button>
          <button role="tab" aria-selected={mode === 'toy'} className={mode === 'toy' ? s.on : ''} onClick={() => { setMode('toy'); setSeat(null); }}>Rehearsal<span className={s.extra}> · 80 seats</span></button>
        </div>
        <form onSubmit={go} className={s.find}>
          <label htmlFor="seat-q" className="sr-only">Find a seat</label>
          <input id="seat-q" inputMode="numeric" placeholder={`Seat 0–${(sh.seats - 1).toLocaleString('en-US')}`} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn btn-ghost" type="submit">Find</button>
        </form>
      </div>

      <div className={s.grid}>
        <canvas ref={cv} className={s.canvas} onPointerMove={pick} onPointerDown={pick} role="img"
          aria-label={mode === 'glm' ? 'All 19,200 seats of GLM-5.2 on 75 concentric rings.' : 'The 80-seat rehearsal chamber, colored by how often each seat was called.'} />
        <aside className={s.panel} aria-live="polite">
          {seat === null ? (
            <>
              <h3>{mode === 'glm' ? 'Every seat is open.' : 'The rehearsal chamber.'}</h3>
              <p>{mode === 'glm'
                ? 'The model is listed on mainnet once its weights root goes on chain. Until then, all 19,200 seats are waiting for their first holders. Point at a ring to see a seat.'
                : 'Six holders on a local validator. Brighter seats were called more often across the three rehearsal prompts; red seats are the front bench. Point at one to see who held it.'}</p>
            </>
          ) : (
            <>
              <p className={s.seatNo}>Seat <Roll live value={seat.toLocaleString('en-US')} /></p>
              <dl className={s.meta}>
                <div><dt>Layer</dt><dd className="mono"><Roll live value={layer ?? 0} /></dd></div>
                <div><dt>Expert</dt><dd className="mono"><Roll live value={expert ?? 0} /></dd></div>
                {mode === 'glm' ? (
                  <>
                    <div><dt>Weights</dt><dd className="mono">≈ 20 MB at 4-bit</dd></div>
                    <div><dt>Holders</dt><dd>open when listed</dd></div>
                  </>
                ) : (
                  <>
                    <div><dt>Calls in the rehearsal</dt><dd className="mono">{R.heat[seat]}</dd></div>
                    <div><dt>Bench</dt><dd>{R.front.includes(seat) ? 'front' : 'back'}</dd></div>
                  </>
                )}
              </dl>
              {mode === 'toy' && (
                <table className={`table ${s.holders}`}>
                  <thead><tr><th>Held by</th><th className="r">Share by holdings</th></tr></thead>
                  <tbody>
                    {holders.map((h) => {
                      const held = Number(BigInt(h.holdings) / 1_000_000n);
                      return <tr key={h.label}><td>{h.label}{h.dropped ? ' (dropped)' : ''}</td><td className="r mono">{Math.round((held / total) * 100)}%</td></tr>;
                    })}
                  </tbody>
                </table>
              )}
              {mode === 'glm' && (
                <pre className="code">quorum claim --model 1 --seats {seat}</pre>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
