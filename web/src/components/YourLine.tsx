'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { brand } from '@/lib/brand';
import { WHOLE_GB, type RunModel } from '@/lib/fits';
import { lasts, ONE_EXPERT, partHere, PUBLISHED, timeLine } from '@/lib/line';
import { step } from '@/lib/step';
import { Words } from './Words';
import s from './YourLine.module.css';

/** How long a visitor's own line would need for the whole model and for one expert of it, and then both of them side by side at that speed. */
export function YourLine({ model: { name, path } }: { model: RunModel }) {
  const [at, setAt] = useState<'idle' | 'timing' | 'done' | 'failed'>('idle'), [rate, setRate] = useState(0), [far, setFar] = useState(0), [since, setSince] = useState(0);
  const stop = useRef<AbortController | null>(null), began = useRef(0);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (at !== 'done') return;
    began.current = performance.now();
    setSince(0);
    const id = setInterval(() => { if (!document.hidden) setSince((performance.now() - began.current) / 1000); }, 100);
    return () => clearInterval(id);
  }, [at]);

  const go = async () => {
    stop.current?.abort();
    const ac = new AbortController();
    stop.current = ac;
    setAt('timing'); setRate(0); setFar(0);
    step('linetime');
    try {
      const got = await timeLine(name, (r, part) => { if (!ac.signal.aborted) { setRate(r); setFar(part); } }, ac.signal);
      if (!ac.signal.aborted) { setRate(got); setAt('done'); }
    } catch { if (!ac.signal.aborted) setAt('failed'); }
  };

  const mbit = (rate * 8) / 1e6, all = PUBLISHED[name] / rate, one = ONE_EXPERT / rate, done = at === 'done';
  const post = done && `https://x.com/intent/post?text=${encodeURIComponent(`${name} would take my line ${lasts(all)} to download.\n\nOne of its 19,200 experts: ${lasts(one)}. @quorumchamber`)}&url=${encodeURIComponent(`${brand.site}${path}#line`)}`;
  const rows = [
    { what: 'One of its experts', size: '75.5 MB', takes: one, one: true },
    { what: `All of ${name}`, size: '1.5 TB', takes: all, one: false },
  ];
  return (
    <section id="line" className={s.line} aria-labelledby="line-head">
      <div className={s.head}>
        <h2 id="line-head" className="display"><Words>How long would it take you to download?</Words></h2>
        <div>
          <p className="lede">This times your line to the place its authors keep {name}. It reads 20 MB and keeps nothing.</p>
          <p className={s.go}><button type="button" className={`btn ${done ? 'btn-ghost' : 'btn-primary'}`} disabled={at === 'timing'} onClick={() => void go()}>{at === 'timing' ? `Timing, ${Math.round(far * 100)}%` : done ? 'Time it again' : 'Time my line'}</button>
            {post && <a className="btn btn-primary" href={post} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post my result</a>}</p>
        </div>
      </div>
      <dl className={s.rows} aria-live="polite" data-on={done || undefined}>
        {rows.map((r) => {
          const part = done ? Math.min(1, since / r.takes) : 0;
          return (
            <div key={r.what} data-one={r.one || undefined}>
              <dt>{r.what}<span className="num">{r.size}</span></dt>
              <dd>
                <b className="num">{done ? lasts(r.takes) : r.one ? 'seconds' : 'hours, or days'}</b>
                <i aria-hidden="true"><u style={{ transform: `scaleX(${part})` }} /></i>
                <span className="num" aria-hidden="true">{!done ? '' : part >= 1 ? 'It’s here' : `${partHere(since, r.takes)} here`}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className={`note ${s.note}`} role="status">
        {at === 'failed' ? 'Hugging Face didn’t answer. Try again in a moment.'
          : done ? <>Your line reads {mbit < 10 ? mbit.toFixed(1) : Math.round(mbit)} megabits a second from Hugging Face right now, and both bars run at that speed. Packed to 4 bits all of it is about {Math.round(WHOLE_GB)} GB, still {lasts((WHOLE_GB * 1e9) / rate)}. <Link className="link" href="/600/">Take one expert for real</Link>, and your browser answers for it.</>
          : 'Nothing is read until you press. Then both of them start at the speed your line has.'}
      </p>
    </section>
  );
}
