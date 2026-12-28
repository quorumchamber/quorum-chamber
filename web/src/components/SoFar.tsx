'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import saved from '@/data/sofar.json';
import { READS } from '@/lib/book';
import { getStatus, type Status } from '@/lib/floor';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './SoFar.module.css';

type Point = { t: number; calls: number; checked: number };

const DAY = 86_400_000, EVERY_MS = 15_000, n = (v: number) => v.toLocaleString('en-US');
const SAVED: Point[] = [{ t: Date.parse(saved.since), calls: 0, checked: 0 }, ...saved.at.map(([t, calls, checked]) => ({ t: Date.parse(t as string), calls: calls as number, checked: checked as number }))];
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const hour = (t: number) => `${day(t)}, ${new Date(t).toISOString().slice(11, 16)} UTC`;
/** A round step that gives three to five lines. */
const stepOf = (top: number) => [1e5, 2e5, 5e5, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8].find((v) => top / v < 5) ?? 1e9;
const size = (v: number) => (v >= 1e6 ? `${v / 1e6}M` : `${v / 1e3}K`);

/** What the live model has counted since it was switched on: how many answers were worked out twice, and what its seats were asked. The book it reads between questions is checked like a question, but isn't in `seatCalls`. */
export function SoFar() {
  const [live, setLive] = useState<Status | null>(null), [at, setAt] = useState<number | null>(null), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let near = false, gone = false;
    const look = () => { if (near && !document.hidden) getStatus(AbortSignal.timeout(8000)).then((v) => { if (!gone && v.phase === 'ready' && v.seatCalls) setLive(v); }).catch(() => {}); };
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; look(); }, { rootMargin: '500px' }), t = setInterval(look, EVERY_MS);
    if (box.current) io.observe(box.current);
    return () => { gone = true; io.disconnect(); clearInterval(t); };
  }, []);

  const last = SAVED[SAVED.length - 1], calls = Math.max(last.calls, live?.seatCalls?.total ?? 0), checked = Math.max(last.checked, live?.audit.checked ?? 0), off = live ? live.audit.checked - live.audit.identical : 0, words = live?.guests?.book?.done ?? 0;
  const { points, from, to, top, days, lines } = useMemo(() => {
    const points = live && checked > last.checked ? [...SAVED, { t: Date.now(), calls, checked }] : SAVED, from = SAVED[0].t, to = points[points.length - 1].t, top = checked * 1.06, step = stepOf(top), days: number[] = [];
    for (let t = Math.ceil(from / DAY) * DAY; t < to; t += DAY) days.push(t);
    const some = Math.ceil(days.length / 7);
    return { points, from, to, top, days: days.filter((_, i) => i % some === 0), lines: Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step) };
  }, [live, calls, checked, last.checked]);
  const x = (t: number) => ((t - from) / (to - from)) * 100, y = (v: number) => 100 - (v / top) * 100, path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(2)} ${y(p.checked).toFixed(2)}`).join('');
  const seen = at === null ? null : points[at];
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), t = from + ((e.clientX - r.left) / r.width) * (to - from);
    setAt(points.reduce((best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best].t - t) ? i : best), 0));
  };

  return (
    <section ref={box} id="record" className={`section ${s.far}`} aria-label="What the live model has counted so far">
      <div className="wrap">
        <div className={s.top}>
          <h2 className="display"><span>Checked <Roll live value={n(checked)} /> times.</span> <span className="lit"><Words>{off ? `Wrong ${n(off)} times.` : 'Never a byte off.'}</Words></span></h2>
          <p className="lede">The live model asks its seats 128 times for each token. A copy of 32 of its 1,024 seats works out every call they get a second time, and the two answers have to match to the byte.</p>
        </div>
        <div className={s.grid}>
          <dl className={s.sums}>
            <div><dt>Calls its seats answered for questions</dt><dd><Roll live value={n(calls)} /></dd></div>
            <div><dt>Words of its book visitors’ browsers worked on</dt><dd>{words ? <Roll live value={n(words)} /> : <>&nbsp;</>}</dd></div>
            <div><dt>To catch the machine we told to lie</dt><dd>1.2 s</dd></div>
          </dl>
          <figure className={s.fig}>
            <figcaption>{seen ? <><b>{n(seen.checked)}</b> checks by {hour(seen.t)}</> : <>Answers checked since {day(from)}</>}</figcaption>
            <div className={s.plot} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} role="img" aria-label={`Answers of the live model’s seats that were checked, from none on ${day(from)} to ${n(checked)} on ${day(to)}.`}>
              {lines.map((v) => <i key={v} className={s.line} style={{ top: `${y(v)}%` }}><span>{size(v)}</span></i>)}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path className={s.area} d={`${path}L100 100L0 100Z`} /><path className={s.curve} d={path} /></svg>
              {seen ? <><i className={s.hair} style={{ left: `${x(seen.t)}%` }} /><i className={s.dot} style={{ left: `${x(seen.t)}%`, top: `${y(seen.checked)}%` }} /></> : <i className={s.dot} style={{ left: '100%', top: `${y(checked)}%` }} />}
            </div>
            <div className={s.days} aria-hidden="true">{days.map((t) => <span key={t} style={{ left: `${x(t)}%` }}>{day(t)}</span>)}</div>
          </figure>
        </div>
        <p className={s.note}>Most of the questions are ours so far, because we test it a lot. Between questions the model reads {READS.title}, and that’s checked the same way. Before it was live we rehearsed all of it with six wallets. <Link className="link" href="/record/">See the rehearsal</Link></p>
      </div>
    </section>
  );
}
