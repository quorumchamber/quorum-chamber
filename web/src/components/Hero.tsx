'use client';

import { AskBar } from './AskBar';
import { LatestPill } from './LatestPill';
import { Contract } from './Contract';
import { DownloadsLine } from './Downloads';
import { launched } from '@/lib/brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import Planet, { LAYER_MS, PACKETS, SLOWDOWN, type Telemetry } from './Planet';
import { spectrumRgba } from '@/lib/spectrum';
import { TODAY } from '@/lib/today';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Hero.module.css';

/** Next to the rest of it, and on a phone under the question box, so that the box is on the first screen. */
const PAID = `Hold the token and your machine can answer for seats. ${TODAY}`;
const RTT_MS = 20;
const VECTOR_BYTES = GLM.hidden * 2;
const TOKEN_BYTES = GLM.sparse * GLM.topK * 2 * VECTOR_BYTES;

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
const where = (lat: number, lon: number) => `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'}`;

function Ticks({ layer, phase }: { layer: number; phase: Telemetry['phase'] }) {
  return (
    <span className={s.ticks} aria-hidden="true">
      {Array.from({ length: GLM.sparse }, (_, i) => (
        <i key={i} style={{ '--c': spectrumRgba(i / 74) } as React.CSSProperties} className={i < layer ? s.done : i === layer ? (phase === 'back' ? s.back : s.now) : ''} />
      ))}
    </span>
  );
}

export function Hero() {
  const [layout, setLayout] = useState<'wide' | 'narrow' | null>(null);
  const [t, setT] = useState<Telemetry>({ token: 1, layer: 0, phase: 'out', experts: [], calledThisToken: 0, lat: 0, lon: 0 });
  const tag = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 900px)');
    const set = () => setLayout(mq.matches ? 'wide' : 'narrow');
    mq.addEventListener('change', set);
    // On a phone the planet is under the first screen, and drawing it would hold up the question box. It comes with the first scroll, or once nothing else is going on.
    const later = () => { if (!(document.activeElement instanceof HTMLInputElement)) set(); };
    if (mq.matches) set(); else window.addEventListener('scroll', set, { once: true, passive: true });
    const id = mq.matches ? undefined : setTimeout(later, 3500);
    return () => { mq.removeEventListener('change', set); window.removeEventListener('scroll', set); clearTimeout(id); };
  }, []);

  const onTelemetry = useCallback((x: Telemetry) => setT(x), []);

  const done = t.layer + (t.phase === 'back' ? 1 : 0.5);
  const moved = (t.layer * GLM.topK * 2 + (t.phase === 'back' ? GLM.topK * 2 : GLM.topK)) * VECTOR_BYTES;
  const model = GLM.dense + t.layer + 1;

  return (
    <section className={s.hero} aria-label={`${GLM.name}, spread across its holders`}>
      <div className={s.stage}>
        {layout && <Planet layout={layout} onTelemetry={onTelemetry} floorTag={tag} />}
        <div ref={tag} className={s.floorTag} aria-hidden="true">
          <span className={s.tagHead}>Your floor <b>{GLM.floorGB} GB</b></span>
          <span className={s.tagWhere}>{t.lat || t.lon ? <Roll live value={where(t.lat, t.lon)} /> : ' '}</span>
          <span className={s.tagPhase}>{t.phase === 'out' ? `${GLM.topK} × ${GLM.vectorKB} KB out` : `${GLM.topK} answers back`}</span>
        </div>
      </div>

      <div className={`wrap ${s.copy}`}>
        <div className={s.pill} data-now=""><LatestPill /></div>
        <h1 className={`display ${s.h1}`} data-r="" style={{ ['--rd' as string]: '40ms' }}>
          <Words>Big AI doesn’t fit on your laptop.</Words>
          <span className={`${s.second} lit`}><Words>It fits on all of ours.</Words></span>
        </h1>
        <p className={s.sub} data-now="" style={{ ['--rd' as string]: '120ms' }}>
          Quorum is AI inference settled on Solana. GLM-5.2, a 744B open model, gets cut into 19,200 seats small enough for ordinary computers.<span className={s.pay}> {PAID}</span>
        </p>
        <div className={s.ask} data-now="" style={{ ['--rd' as string]: '180ms' }}><AskBar /></div>
        <p className={`${s.sub} ${s.payUnder}`}>{PAID}</p>
        <div className={s.ctas} data-now="" style={{ ['--rd' as string]: '240ms' }}>
          {launched && <Contract compact className={s.ca} />}
          <DownloadsLine className={s.ca} />
        </div>
      </div>

      <div className={s.strip} role="group" aria-label="One token of GLM-5.2, slowed down">
        <div className={`wrap ${s.stripIn}`} data-r="" data-kids="" style={{ ['--rd' as string]: '760ms' }}>
          <div className={`${s.cell} ${s.lead}`}>
            <span className={s.label}>One token of {GLM.name}, slowed {SLOWDOWN}×</span>
            <span className={s.big}>
              <Roll live value={String(t.layer + 1).padStart(2, '0')} />
              <span className={s.of}> / {GLM.sparse} expert layers</span>
            </span>
            <Ticks layer={t.layer} phase={t.phase} />
          </div>
          <div className={s.cell}>
            <span className={s.label}>Seats called</span>
            <span className={s.val}><Roll live value={t.calledThisToken + (t.phase === 'out' ? GLM.topK : 0)} /><span className={s.of}> of {GLM.sparse * GLM.topK}</span></span>
          </div>
          <div className={s.cell}>
            <span className={s.label}>Moved</span>
            <span className={s.val}><Roll live value={mb(moved)} /><span className={s.of}> of {mb(TOKEN_BYTES)} MB</span></span>
          </div>
          <div className={s.cell}>
            <span className={s.label}>At {RTT_MS} ms a trip</span>
            <span className={s.val}><Roll live value={((done * RTT_MS) / 1000).toFixed(2)} /><span className={s.of}> of {((GLM.sparse * RTT_MS) / 1000).toFixed(2)} s</span></span>
          </div>
          <div className={`${s.cell} ${s.route}`}>
            <span className={s.label}>Layer {model} gate picked</span>
            <span className={s.experts}>
              {t.experts.length ? t.experts.map((e, i) => <Roll key={i} live spin delay={i * 40} value={String(e).padStart(3, '0')} />) : <span>&nbsp;</span>}
            </span>
          </div>
        </div>
        <p className={`wrap ${s.foot}`} data-r="" style={{ ['--rd' as string]: '1100ms' }}>
          Illustrative: routing in {GLM.name}&rsquo;s exact shape, holders placed on the lights of real cities. Each white train is one {GLM.vectorKB} KB vector on its way to a seat, {PACKETS} full-size packets long; green is the answer coming back. One layer takes {LAYER_MS.toLocaleString('en-US')} ms here and about {RTT_MS} ms on a fast network.
        </p>
      </div>
    </section>
  );
}
