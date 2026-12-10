'use client';

import { useState } from 'react';
import { GLM, seatsForRam } from '@/lib/glm';
import { PHOTOS, Photo } from './Photo';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './TakeASeat.module.css';

const STOPS = [8, 16, 32, 64, 128, 256, 512];

export function TakeASeat() {
  const [i, setI] = useState(1);
  const gb = STOPS[i];
  const seats = Math.min(GLM.seats, seatsForRam(gb));
  const tokens = seats * 1000;
  const share = (seats / GLM.seats) * 100;
  return (
    <section id="seat" className={`section ${s.seat}`}>
      <Photo name="dram" caption={false} className={s.photo} />
      <div className="wrap over">
        <p className="kicker">Take a seat</p>
        <div className={s.top}>
          <h2 className="display"><Words>Spare memory</Words><br /><span className="lit"><Words>is a seat in the chamber.</Words></span></h2>
          <p className="lede">A seat is about 20 MB of weights held in RAM. Point your machine at the seats you can hold, back them with tokens, and every call to them pays your wallet in USDC.</p>
        </div>
        <p className="credit">{PHOTOS.dram.caption}</p>
        <div className={s.grid}>
          <div className={`panel ${s.calc}`}>
              <label htmlFor="ram" className={s.calcLabel}>Free memory on your machine</label>
              <div className={s.sliderRow}>
                <input id="ram" type="range" min={0} max={STOPS.length - 1} step={1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-valuetext={`${gb} GB`} />
                <output className="mono num"><Roll live value={gb} /> GB</output>
              </div>
              <dl className={s.out}>
                <div><dt>Seats you can hold</dt><dd className="num"><Roll live value={seats.toLocaleString('en-US')} /></dd></div>
                <div><dt>Tokens to back them</dt><dd className="num"><Roll live value={tokens.toLocaleString('en-US')} /></dd></div>
                <div><dt>Share of GLM-5.2</dt><dd className="num"><Roll live value={`${share < 10 ? share.toFixed(1) : Math.round(share)}%`} /></dd></div>
              </dl>
              <p className="note">At the proposed 1,000 tokens a seat. Two 256 GB servers hold the whole model.</p>
          </div>

          <div className={`panel ${s.cli}`}>
            <h3>From the command line</h3>
            <pre className="code">
              <span className="c"># claim seats with what your wallet holds</span>{'\n'}
              <span className="p">$ </span>quorum claim --model 1 --seats 0-799 \{'\n'}
              {'    '}--wallet id.json --endpoint https://seat.example:7401{'\n\n'}
              <span className="c"># serve them; tallies redeem every 10 minutes</span>{'\n'}
              <span className="p">$ </span>quorum seat --model 1 --wallet id.json --node-key node.json{'\n\n'}
              <span className="c"># or ask, from any laptop</span>{'\n'}
              <span className="p">$ </span>quorum tab open --deposit 5 --wallet id.json{'\n'}
              <span className="p">$ </span>quorum ask &quot;what fits in a laptop?&quot; --tab 1 --wallet id.json
            </pre>
            <p className="note">The CLI runs the rehearsal chamber today. The GLM-5.2 seat runtime is a fork of Colibri, which already serves GLM-5.2 from GPU, RAM or disk; Quorum adds one more place an expert can live: another holder&rsquo;s memory.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
