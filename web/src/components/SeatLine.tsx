'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Status } from '@/lib/floor';
import { lineUp, pace, ticks } from '@/lib/lineUp';
import s from './SeatLine.module.css';

const TOP = 14;
const n = (v: number) => v.toLocaleString('en-US');

/** All 1,024 seats of the live demo in a row, the quietest on the left. Whoever wonders whether a seat sits idle can look it up. */
export function SeatLine({ counts, since, holders, choose }: { counts: NonNullable<Status['seatCalls']>; since: string; holders: string[][]; choose: (id: number, hold: boolean) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [rank, setRank] = useState<number | null>(null);
  const line = useMemo(() => lineUp(counts.calls), [counts]);
  const N = line.order.length, seat = rank === null ? null : line.order[rank], mine = seat === null ? 0 : counts.calls[seat];

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const box = c.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
    if (!W || !H) return;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!, y = (v: number) => H - (v / Math.max(1, line.most)) * (H - TOP * dpr);
    ctx.font = `${12 * dpr}px ${getComputedStyle(c).fontFamily}`;
    for (const v of ticks(line.most)) {
      ctx.fillStyle = 'rgba(206, 224, 255, 0.12)';
      ctx.fillRect(0, Math.round(y(v)), W, dpr);
      ctx.fillStyle = '#7b8596';
      ctx.fillText(`${n(v)} calls`, 0, Math.round(y(v)) - 6 * dpr);
    }
    ctx.fillStyle = '#5d6b80';
    ctx.beginPath();
    ctx.moveTo(0, H);
    line.order.forEach((id, k) => { const top = y(counts.calls[id]); ctx.lineTo((k / N) * W, top); ctx.lineTo(((k + 1) / N) * W, top); });
    ctx.lineTo(W, H);
    ctx.fill();
    const bar = (k: number, wide: number, color: string) => { const top = y(counts.calls[line.order[k]]); ctx.fillStyle = color; ctx.fillRect(((k + 0.5) / N) * W - wide / 2, top, wide, H - top); };
    line.order.forEach((id, k) => { if (holders[id].length) bar(k, Math.max(1.5 * dpr, W / N), '#6c9bff'); });
    if (rank !== null) bar(rank, 3 * dpr, '#ffffff');
  }, [line, counts, holders, rank, N]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [draw]);

  const point = (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setRank(Math.max(0, Math.min(N - 1, Math.floor(((e.clientX - box.left) / box.width) * N))));
  };
  const end = (k: number, name: string) => (
    <div>
      <dt>{name}</dt>
      <dd><button type="button" onClick={() => setRank(k)}>Seat {n(line.order[k])}</button> <span>{pace(counts.calls[line.order[k]], line.words)}</span></dd>
    </div>
  );

  return (
    <section className={s.line} id="line" aria-labelledby="line-title">
      <div className={s.top}>
        <div>
          <h3 id="line-title">{line.called === N ? 'Every seat gets called' : `${n(line.called)} of ${n(N)} seats called so far`}</h3>
          <p>All {n(N)} seats in a row, the quietest on the left. The model has read or written {n(Math.round(line.words))} words since {since}, most of them in our own tests. Ask it other things and the order changes.</p>
        </div>
        <p className={s.now} aria-live="polite">
          {seat === null ? 'Point at the row to find a seat.' : (
            <>
              <b>Seat {n(seat)}</b> {mine ? `${n(mine)} calls, one ${pace(mine, line.words)}` : 'Not called yet'}
              <span>{holders[seat].length ? 'Has a holder' : 'Nobody holds it yet'}. <a href={`/seat/?seat=${seat}#claim`}>Take this seat</a></span>
            </>
          )}
        </p>
      </div>
      <div className={s.plot}>
        <canvas ref={cv} aria-hidden="true" />
        <input type="range" min={0} max={N - 1} value={rank ?? 0} aria-label="Seats from the quietest to the busiest" aria-valuetext={seat === null ? 'No seat chosen' : `Seat ${seat}, ${mine} calls`}
          onChange={(e) => setRank(Number(e.target.value))} onPointerMove={point} onPointerDown={point} onClick={() => { if (seat !== null) choose(seat, true); }} />
      </div>
      <dl className={s.ends}>
        {end(0, 'Quietest')}
        {end(N >> 1, 'Middle')}
        {end(N - 1, 'Busiest')}
      </dl>
      <p className={s.key}><i />Has a holder</p>
    </section>
  );
}
