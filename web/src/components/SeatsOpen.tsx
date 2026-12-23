'use client';

import { useEffect, useRef, useState } from 'react';
import { getStatus, type Second } from '@/lib/floor';
import { Roll } from './Roll';
import s from './SeatsOpen.module.css';

const n = (v: number) => v.toLocaleString('en-US');

/** How many of the live model's seats are still free, as the floor counts them. Says nothing when the floor can't be asked. */
export function SeatsOpen() {
  const [v, setV] = useState<{ total: number; second: Second } | null>(null), [mute, setMute] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true, near = false;
    const pull = () => {
      if (!near || document.hidden) return;
      getStatus(AbortSignal.timeout(8000)).then((st) => { if (!alive) return; setMute(!st.second); if (st.second) setV({ total: st.model.seats, second: st.second }); }, () => { if (alive) setMute(true); });
    };
    const io = new IntersectionObserver(([e]) => { const was = near; near = e.isIntersecting; if (near && !was) pull(); }, { rootMargin: '600px' });
    if (box.current) io.observe(box.current);
    const t = setInterval(pull, 20_000);
    return () => { alive = false; clearInterval(t); io.disconnect(); };
  }, []);
  const taken = v?.second.seats ?? 0;
  return (
    <div ref={box} className={mute && !v ? undefined : s.box}>
      {v && (
        <>
          <p className={s.now}><b className="num"><Roll live value={n(v.total - taken)} /></b><span>seats open on the live model<small>{n(taken)} of {n(v.total)} taken</small></span></p>
          <div className={s.bar} aria-hidden="true"><i style={{ width: `${(taken / v.total) * 100}%` }} /></div>
        </>
      )}
    </div>
  );
}
