'use client';

import { useEffect, useRef, useState } from 'react';
import { getStatus, type Status } from '@/lib/floor';
import { Roll } from '../Roll';
import s from './figs.module.css';

const n = (x: number | string) => Number(x).toLocaleString('en-US');

export function LiveAudit() {
  const [st, setSt] = useState<Status | null>(null);
  const [down, setDown] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = true;
    const tick = async () => {
      try {
        const v = await getStatus(AbortSignal.timeout(8000));
        if (alive) { setSt(v); setDown(false); }
      } catch {
        if (alive) setDown(true);
      }
      if (alive && visible) timer = setTimeout(tick, 10000);
    };
    const io = new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting;
      if (visible && !was) { clearTimeout(timer); tick(); }
    });
    if (root.current) io.observe(root.current);
    tick();
    return () => { alive = false; clearTimeout(timer); io.disconnect(); };
  }, []);

  const calls = st ? st.machines.reduce((a, m) => a + Number(m.calls), 0) : 0;
  const ready = st?.phase === 'ready';
  return (
    <div ref={root} className={s.live}>
      <p className={s.sub} style={{ margin: 0 }}>The live chamber checks as it goes</p>
      <div className={s.liveTop}>
        <span className={`${s.dot} ${ready ? '' : s.dotOff}`} />
        {st ? (ready ? <>Live now · OLMoE 7B on six machines · up {Math.floor(st.upSecs / 3600)}h {Math.floor((st.upSecs % 3600) / 60)}m</> : <>Live chamber: {st.step || st.phase}</>) : down ? <>The live chamber is resting. Its last proof is on the live page.</> : <>Asking the live chamber…</>}
      </div>
      <div className={s.stats} style={{ ['--cols' as string]: 2, marginTop: 0 }}>
        <div className={s.stat}><span className={s.statBig}>{st ? <Roll value={n(st.audit.checked)} live /> : '·'}</span><span className={s.statLabel}>expert answers the floor recomputed and compared, byte for byte</span></div>
        <div className={s.stat}><span className={s.statBig}><em>{st ? <Roll value={n(st.audit.checked - st.audit.identical)} live /> : '·'}</em></span><span className={s.statLabel}>different. A seat that differs is dropped and paid nothing</span></div>
      </div>
      {st && (
        <div className={s.machines}>
          {st.machines.map((m) => <div key={m.label} className={s.machine}><b><Roll value={n(m.calls)} live /></b>{m.label}</div>)}
        </div>
      )}
      <p className={s.note} style={{ margin: 0 }}>{st ? <>{n(calls)} expert calls answered by the six machines since the floor started, counted by the floor.</> : <>Numbers come from the floor&rsquo;s status, refreshed every 10 seconds.</>}</p>
    </div>
  );
}
