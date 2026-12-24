'use client';

import { useEffect, useRef, useState } from 'react';
import { MOST_EACH, enough, machines, nobodyThere, wordsRight } from '@/lib/awake';
import { GLM } from '@/lib/glm';
import { GOT_RIGHT } from '@/lib/sendHome';
import { spectrumRgba } from '@/lib/spectrum';
import { Roll } from '../Roll';
import s from './figs.module.css';

const LAYER = 256, TOP = 75;
const PEOPLE = Array.from({ length: MOST_EACH }, (_, i) => i + 1);
const closed = machines(LAYER);

export function Awake() {
  const [away, setAway] = useState(50), [each, setEach] = useState(4), cv = useRef<HTMLCanvasElement>(null);
  const p = away / 100, empty = nobodyThere(p, each), need = enough(p), share = empty * 100;

  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const draw = () => {
      const w = c.clientWidth, cols = w < 520 ? 16 : 32, rows = LAYER / cols, gap = w < 520 ? 4 : 5, cw = (w - gap * (cols - 1)) / cols, ch = Math.min(34, cw * 1.15), d = Math.min(3, window.devicePixelRatio || 1);
      const h = rows * ch + (rows - 1) * gap;
      c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.height = `${h}px`;
      const g = c.getContext('2d')!;
      g.scale(d, d);
      for (let i = 0; i < LAYER; i++) {
        const x = (i % cols) * (cw + gap), y = Math.floor(i / cols) * (ch + gap), sw = (cw - (each - 1)) / each;
        let here = 0;
        for (let j = 0; j < each; j++) {
          const on = closed[i * MOST_EACH + j] >= p;
          if (on) here++;
          g.fillStyle = on ? spectrumRgba((i % cols) / (cols - 1), 0.95) : 'rgba(206, 224, 255, 0.09)';
          g.fillRect(x + j * (sw + 1), y, sw, ch);
        }
        if (!here) { g.clearRect(x - 1, y - 1, cw + 2, ch + 2); g.strokeStyle = '#f2b45a'; g.lineWidth = 1.5; g.strokeRect(x + 0.75, y + 0.75, cw - 1.5, ch - 1.5); }
      }
    };
    draw();
    const o = new ResizeObserver(draw);
    o.observe(c);
    return () => o.disconnect();
  }, [p, each]);

  const pct = share === 0 ? '0' : share < 0.1 ? '<0.1' : share < 10 ? share.toFixed(1) : String(Math.round(share));
  return (
    <>
      <div className={s.awakeSet}>
        <div>
          <label htmlFor="away">Machines that are off right now</label>
          <div className={s.awakeRange}>
            <input id="away" className="range" style={{ '--at': away / TOP } as React.CSSProperties} type="range" min={0} max={TOP} step={5} value={away} onChange={(e) => setAway(Number(e.target.value))} aria-valuetext={`${away}%`} />
            <output className="num">{away}%</output>
          </div>
        </div>
        <div>
          <span id="each-label" className={s.eachLabel}>Holders on each seat</span>
          <div role="group" aria-labelledby="each-label" className={s.each}>
            {PEOPLE.map((k) => <button key={k} type="button" aria-pressed={each === k} onClick={() => setEach(k)}>{k}</button>)}
          </div>
        </div>
      </div>
      <canvas ref={cv} className={s.awake} role="img" aria-label={`One GLM-5.2 layer of 256 seats with ${each} on each. With ${away}% of machines off, about ${pct}% of seats have nobody there.`} />
      <p className={s.awakeKey}><span><i className={s.keyOn} />Machine that is on</span><span><i className={s.keyOff} />Off</span><span><i className={s.keyNone} />Seat with nobody there</span></p>
      <div className={s.stats} aria-live="polite">
        <div className={s.stat}><span className={s.statBig}><Roll live value={`${pct}%`} /></span><span className={s.statLabel}>of seats empty, about {Math.round(empty * GLM.seats).toLocaleString('en-US')} of GLM-5.2&rsquo;s {GLM.seats.toLocaleString('en-US')}</span></div>
        <div className={s.stat}><span className={s.statBig}><Roll live value={String(Math.round(wordsRight(empty)))} /></span><span className={s.statLabel}>next words right on our demo&rsquo;s model, against {GOT_RIGHT[0]} with every seat filled</span></div>
        <div className={s.stat}><span className={s.statBig}><Roll live value={String(need)} /></span><span className={s.statLabel}>{need === 1 ? 'holder' : 'holders'} on a seat {need === 1 ? 'keeps' : 'keep'} nine in ten answering</span></div>
      </div>
    </>
  );
}
