'use client';

import { useEffect, useRef, useState } from 'react';
import { getHolders, getStatus } from '@/lib/floor';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Early.module.css';

const MOST = 16;
/** The part of a day's money the demo spends on its book (node/src/real/reader.ts). The rest waits for people's questions. */
const BOOK = 0.9;
const n = (v: number) => v.toLocaleString('en-US');
const PART = ['', 'All of the day’s work', 'Half of the day’s work', 'A third of the day’s work', 'A quarter of the day’s work', 'A fifth of the day’s work', 'A sixth of the day’s work', 'A seventh of the day’s work', 'An eighth of the day’s work', 'A ninth of the day’s work', 'A tenth of the day’s work'];

/** The day's paid checking is a fixed amount, shared by the machines that are on: what one more tab would get of it. */
export function Early() {
  const [on, setOn] = useState<number | null>(null), [day, setDay] = useState(450_000), [tabs, setTabs] = useState(1), touched = useRef(false), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let alive = true, near = false;
    const pull = () => {
      if (!near || document.hidden) return;
      getHolders('', AbortSignal.timeout(10_000)).then((h) => {
        if (!alive || !h) return;
        const here = h.holders.filter((x) => x.state === 'here').length;
        setOn(here);
        if (!touched.current) setTabs(Math.min(MOST, here + 1));
      }, () => {});
    };
    const io = new IntersectionObserver(([e]) => { const was = near; near = e.isIntersecting; if (near && !was) pull(); }, { rootMargin: '400px' });
    if (box.current) io.observe(box.current);
    getStatus(AbortSignal.timeout(10_000)).then(({ second: v }) => { if (alive && v && Number(v.pricePerMCalls) > 0) setDay(Math.round((Number(v.dailyMicro) * BOOK * 1e6) / Number(v.pricePerMCalls))); }, () => {});
    const t = setInterval(pull, 30_000);
    return () => { alive = false; clearInterval(t); io.disconnect(); };
  }, []);

  const each = Math.floor(day / tabs / 100) * 100;
  return (
    <section id="early" ref={box} className={`wrap ${s.block}`}>
      <div className={s.intro}>
        <h2 className="display"><Words>Sit down early,</Words> <span className="lit"><Words>get a bigger slice.</Words></span></h2>
        <p className="lede">Every day the live model has the same amount of paid checking to hand out. It goes to the machines that are on, so the fewer there are, the more each one gets.</p>
      </div>
      <div className={`panel ${s.box}`}>
        <div className={s.top}>
          <p className={s.sum}><b className="num"><Roll value={n(each)} live /></b><span>calls a day for your tab, at most</span></p>
          <p className={s.part}>{PART[tabs] ?? `One of ${tabs} equal slices`}</p>
        </div>
        <div className={s.bar} role="img" aria-label={`The day’s work cut into ${tabs} ${tabs === 1 ? 'piece' : 'pieces'}. One is yours.`}>
          {Array.from({ length: tabs }, (_, i) => <i key={i} className={i ? undefined : s.mine} />)}
        </div>
        <div className={s.pick}>
          <label htmlFor="early-tabs">Tabs that are on</label>
          <input id="early-tabs" className="range" style={{ '--at': (tabs - 1) / (MOST - 1) } as React.CSSProperties} type="range" min={1} max={MOST} value={tabs} onChange={(e) => { touched.current = true; setTabs(Number(e.target.value)); }} />
          <output className="num">{tabs}</output>
        </div>
        <div className={s.foot}>
          {on !== null && <p className={s.now}><i aria-hidden="true" />{on === 0 ? 'Right now yours would be the only one.' : `Right now ${on === 1 ? 'one holder is' : `${n(on)} holders are`} on. Yours would make it ${n(on + 1)}.`}</p>}
          <a href="#claim" className="btn btn-primary">Open mine</a>
        </div>
      </div>
      <p className={`note ${s.note}`}>For tabs with 8 seats or more. We pay for this work ourselves, up to $1 a day for everybody together, and a cent buys 5,000 calls. When people pay to ask the model, that comes on top.</p>
    </section>
  );
}
