'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { R } from '@/lib/rehearsal';
import s from './Atlas.module.css';

type Mode = 'glm' | 'toy';
type Shape = { rings: number; per: number; dense: number; seats: number };

const SHAPES: Record<Mode, Shape> = {
  glm: { rings: GLM.sparse, per: GLM.experts, dense: GLM.dense, seats: GLM.seats },
  toy: { rings: R.model.layers - R.model.dense, per: R.model.experts, dense: R.model.dense, seats: R.model.seats },
};

type Geo = { w: number; h: number; cx: number; cy: number; r0: number; r1: number; pad: number };
const geo = (w: number, h: number, mode: Mode): Geo => {
  const r1 = Math.min(w * 0.48, h * 0.92);
  return { w, h, cx: w / 2, cy: h * 0.96, r0: r1 * (mode === 'glm' ? 0.34 : 0.4), r1, pad: 0.03 };
};

function pos(g: Geo, sh: Shape, ring: number, i: number): [number, number] {
  const r = g.r0 + ((g.r1 - g.r0) * ring) / Math.max(1, sh.rings - 1);
  const a = Math.PI * (1 - g.pad) - (Math.PI * (1 - 2 * g.pad) * (i + 0.5)) / sh.per;
  return [g.cx + r * Math.cos(a), g.cy - r * Math.sin(a)];
}

function hit(g: Geo, sh: Shape, x: number, y: number): number | null {
  const dx = x - g.cx, dy = g.cy - y;
  const r = Math.hypot(dx, dy);
  const step = (g.r1 - g.r0) / Math.max(1, sh.rings - 1);
  const ring = Math.round((r - g.r0) / step);
  if (ring < 0 || ring >= sh.rings || dy < -step) return null;
  const a = Math.atan2(dy, dx);
  const i = Math.round(((Math.PI * (1 - g.pad) - a) / (Math.PI * (1 - 2 * g.pad))) * sh.per - 0.5);
  if (i < 0 || i >= sh.per) return null;
  return ring * sh.per + i;
}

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
    const g = geo(rect.width, rect.height, mode);
    const dot = mode === 'glm' ? Math.max(0.8, Math.min(2.1, g.r1 / 300)) : Math.max(4, Math.min(9, g.r1 / 45));
    for (let ring = 0; ring < sh.rings; ring++) {
      for (let i = 0; i < sh.per; i++) {
        const id = ring * sh.per + i;
        const [x, y] = pos(g, sh, ring, i);
        if (mode === 'glm') ctx.fillStyle = 'rgba(243, 236, 223, 0.3)';
        else {
          const heat = R.heat[id] / maxHeat;
          ctx.fillStyle = R.front.includes(id) ? '#b8443a' : `rgba(240, 207, 138, ${0.25 + heat * 0.75})`;
        }
        ctx.beginPath();
        ctx.arc(x, y, id === seat ? dot * (mode === 'glm' ? 3.5 : 1.6) : dot, 0, Math.PI * 2);
        if (id === seat) ctx.fillStyle = '#f3ecdf';
        ctx.fill();
      }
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
    const id = hit(geo(rect.width, rect.height, mode), sh, e.clientX - rect.left, e.clientY - rect.top);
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
          aria-label={mode === 'glm' ? 'All 19,200 seats of GLM-5.2 in 75 rings.' : 'The 80-seat rehearsal chamber, colored by how often each seat was called.'} />
        <aside className={s.panel} aria-live="polite">
          {seat === null ? (
            <>
              <h3>{mode === 'glm' ? 'Every seat is open.' : 'The rehearsal chamber.'}</h3>
              <p>{mode === 'glm'
                ? 'The model is listed on mainnet at launch. Until then, all 19,200 seats are waiting for their first holders. Point at a ring to see a seat.'
                : 'Six holders on a local validator. Brighter seats were called more often across the three rehearsal prompts; red seats are the front bench. Point at one to see who held it.'}</p>
            </>
          ) : (
            <>
              <p className={s.seatNo}>Seat <span className="num">{seat.toLocaleString('en-US')}</span></p>
              <dl className={s.meta}>
                <div><dt>Layer</dt><dd className="mono">{layer}</dd></div>
                <div><dt>Expert</dt><dd className="mono">{expert}</dd></div>
                {mode === 'glm' ? (
                  <>
                    <div><dt>Weights</dt><dd className="mono">≈ 20 MB at 4-bit</dd></div>
                    <div><dt>Holders</dt><dd>open before launch</dd></div>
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
