'use client';

import { useState } from 'react';
import { CALLS_A_WORD, GLM, callsForSeats, seatsForRam } from '@/lib/glm';
import { Roll } from './Roll';
import s from './SeatCalc.module.css';

const STOPS = [8, 16, 32, 64, 128, 256, 512];
export const TOKENS_PER_SEAT = 1000;

export function SeatCalc({ className }: { className?: string }) {
  const [i, setI] = useState(1);
  const gb = STOPS[i];
  const seats = Math.min(GLM.seats, seatsForRam(gb));
  const tokens = seats * TOKENS_PER_SEAT;
  const share = (seats / GLM.seats) * 100;
  return (
    <div className={`panel ${s.calc} ${className ?? ''}`}>
      <label htmlFor="ram" className={s.label}>Free memory on your machine</label>
      <div className={s.slider}>
        <input id="ram" className="range" style={{ '--at': i / (STOPS.length - 1) } as React.CSSProperties} type="range" min={0} max={STOPS.length - 1} step={1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-valuetext={`${gb} GB`} />
        <output className="mono num"><Roll live value={gb} /> GB</output>
      </div>
      <dl className={s.out}>
        <div><dt>Seats you can hold</dt><dd className="num"><Roll live value={seats.toLocaleString('en-US')} /></dd></div>
        <div><dt>Tokens to back them</dt><dd className="num"><Roll live value={tokens.toLocaleString('en-US')} /></dd></div>
        <div><dt>Share of GLM-5.2</dt><dd className="num"><Roll live value={`${share < 10 ? share.toFixed(1) : Math.round(share)}%`} /></dd></div>
      </dl>
      <div className={s.word}>
        <p id="calls-a-word">Calls they answer in each word</p>
        <dl aria-labelledby="calls-a-word">
          {CALLS_A_WORD.map(({ model, calls }) => (
            <div key={model}><dt>{model}</dt><dd className="num"><b><Roll live value={callsForSeats(seats, calls)} /></b> of {calls}</dd></div>
          ))}
        </dl>
      </div>
      <p className="note">At {TOKENS_PER_SEAT.toLocaleString('en-US')} tokens a seat and about {GLM.expertMB} MB of memory per seat. Two 256 GB servers hold the whole model. Calls are an average over all seats; GLM-5.4 has the same seats and walks 28 of the layers twice.</p>
    </div>
  );
}
