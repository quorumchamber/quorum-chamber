'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasSeat } from '@/lib/claim';
import { getHolders, getStatus, sitting, type Holders, type Status } from '@/lib/floor';
import type { Dot } from '@/lib/ring';
import { spectrumRgba } from '@/lib/spectrum';
import { elsewhere, getSubjects, leaning, slug, spoken, subjectHue, type Subjects } from '@/lib/subjects';
import type { Side } from './Atlas';
import s from './Atlas.module.css';
import { AtlasRing } from './AtlasRing';
import { Roll } from './Roll';
import { SeatLine } from './SeatLine';

const LAYERS = 16, EXPERTS = 64, SEATS = LAYERS * EXPERTS;
const n = (v: number) => v.toLocaleString('en-US');
const pct = (v: number) => (v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

/** The live demo's model: how often each seat was called, counted by the floor, who holds it, read from Solana, and what kind
 *  of text calls it. */
export function AtlasLive({ seat, choose, clear }: Side & { clear: () => void }) {
  const [calls, setCalls] = useState<NonNullable<Status['seatCalls']> | null>(null);
  const [since, setSince] = useState('the server last started');
  const [held, setHeld] = useState<Holders | null>(null);
  const [down, setDown] = useState(false);
  const [is, setIs] = useState<Subjects | null>(null);
  const [subject, setSubject] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const pull = () => {
      if (document.hidden) return;
      getStatus(AbortSignal.timeout(8000)).then((v) => { if (alive) { setDown(!v.seatCalls); if (v.seatCalls) setCalls(v.seatCalls); if (v.since) setSince(dayOf(v.since)); } }, () => { if (alive) setDown(true); });
      getHolders('', AbortSignal.timeout(8000)).then((v) => { if (alive && v) setHeld(v); }, () => {});
    };
    pull();
    const t = setInterval(pull, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  useEffect(() => { let alive = true; getSubjects().then((v) => { if (alive) setIs(v); }, () => {}); return () => { alive = false; }; }, []);
  useEffect(() => {
    const read = () => { const at = is?.names.findIndex((v) => `#live/${slug(v)}` === location.hash) ?? -1; if (at >= 0) setSubject(at); };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, [is]);

  const holders = useMemo(() => {
    const maps = (held?.holders ?? []).filter(sitting).map((h) => ({ wallet: h.wallet, map: Uint8Array.from(atob(h.map), (c) => c.charCodeAt(0)) }));
    return Array.from({ length: SEATS }, (_, i) => maps.flatMap((m) => (hasSeat(m.map, i) ? [m.wallet] : [])));
  }, [held]);
  const taken = useMemo(() => holders.filter((h) => h.length).length, [holders]);
  const most = useMemo(() => (calls ? calls.calls.reduce((best, c, i) => (c > calls.calls[best] ? i : best), 0) : 0), [calls]);
  const about = useMemo(() => {
    if (!is || subject === null) return null;
    const fans = leaning(is, subject, SEATS);
    return { fans, first: fans[0] };
  }, [is, subject]);
  const pick = (i: number | null) => { setSubject(i); clear(); history.replaceState(null, '', i === null || !is ? '#live' : `#live/${slug(is.names[i])}`); };
  const dot = useCallback<Dot>((id, room) => {
    if (is && subject !== null) {
      const mine = is.favorite(id) === subject, size = Math.sqrt(is.rate(id, subject));
      return { r: 0.8 + (room * (mine ? 1.15 : 0.8) - 0.8) * size, color: mine ? subjectHue(subject) : 'rgba(146, 164, 190, 0.28)' };
    }
    const size = calls ? Math.sqrt(calls.calls[id] / Math.max(1, calls.calls[most])) : 0;
    return { r: 0.8 + (room - 0.8) * size, color: holders[id].length ? spectrumRgba((id % EXPERTS) / (EXPERTS - 1)) : 'rgba(146, 164, 190, 0.5)' };
  }, [calls, holders, most, is, subject]);

  const by = seat === null ? [] : holders[seat], mine = seat === null || !calls ? 0 : calls.calls[seat];
  const quieter = calls ? calls.calls.filter((c) => c < mine).length / SEATS : 0;
  const favorite = seat === null || !is ? null : is.favorite(seat);
  const ranked = seat === null || !is ? [] : is.names.map((name, i) => ({ name, i, rate: is.rate(seat, i) })).sort((a, b) => b.rate - a.rate).slice(0, 5);
  const chips = is && (
    <div className={s.subjects} role="group" aria-label="Show the seats one subject calls">
      {subject !== null && <button type="button" onClick={() => pick(null)}>All</button>}
      {is.names.map((name, i) => <button key={name} type="button" aria-pressed={subject === i} className={subject === i ? s.picked : ''} style={{ ['--hue' as string]: subjectHue(i) }} onClick={() => pick(subject === i ? null : i)}>{name}</button>)}
    </div>
  );
  return (
    <>
      <div className={s.grid}>
        <AtlasRing rings={LAYERS} per={EXPERTS} seat={seat} choose={choose} dot={dot} label={is && about && subject !== null ? `The live chamber’s 1,024 seats. ${about.fans.length} light up: the ones called mostly for ${is.names[subject].toLowerCase()}.` : `The live chamber’s 1,024 seats, sized by how often each was called. ${n(taken)} have a holder.`} />
        <aside className={s.panel} aria-live="polite">
          {seat === null && is && about && subject !== null ? (
            <>
              <h3>{about.fans.length} seats lean toward {spoken(is.names[subject])}</h3>
              <p>We had the model read short texts on twelve subjects and counted which seats it called. These light up for {spoken(is.names[subject])} and stay mostly quiet for the rest. Nobody assigned that. The model worked it out while it was trained.</p>
              {chips}
              <dl className={`${s.meta} ${s.after}`}>
                <div><dt>Keenest seat</dt><dd className="num">{n(about.first)}</dd></div>
                <div><dt>Called by</dt><dd className="num">{pct(is.rate(about.first, subject))} of the words</dd></div>
                <div><dt>On other subjects</dt><dd className="num">{pct(elsewhere(is, about.first, subject))}</dd></div>
              </dl>
              <div className={s.acts}>
                <a href={`/seat/?subject=${slug(is.names[subject])}#claim`} className="btn btn-primary">Take some of these</a>
                <button type="button" className="btn btn-ghost" onClick={() => choose(about.first, true)}>See seat {n(about.first)}</button>
              </div>
            </>
          ) : seat === null ? (
            <>
              <h3>The seats answering on our site</h3>
              <p>This is OLMoE 7B, the open model on the <Link href="/live/">live page</Link>. A bigger dot was called more often, counted since {since}. A dot in color has a holder.</p>
              <dl className={s.meta}>
                <div><dt>Seats with a holder</dt><dd className="num">{held ? <Roll live value={n(taken)} /> : '…'} of 1,024</dd></div>
                <div><dt>Calls so far</dt><dd className="num">{calls ? <Roll live value={n(calls.total)} /> : '…'}</dd></div>
                <div><dt>Busiest seat</dt><dd className="num">{calls ? `${n(most)}, called ${n(calls.calls[most])} times` : '…'}</dd></div>
              </dl>
              {chips && <><p className={s.label}>Which seats does a subject call?</p>{chips}</>}
              <div className={`${s.acts} ${s.after}`}>
                <button type="button" className="btn btn-ghost" onClick={() => choose(most, true)} disabled={!calls}>Busiest seat</button>
                <Link href="/seat/#claim" className="btn btn-ghost">Take a seat</Link>
              </div>
              <p className={s.quiet}>{down ? 'The live count can’t be read right now.' : 'Point at a dot to see its seat. Click to keep it.'}</p>
            </>
          ) : (
            <>
              <p className={s.seatNo}>Seat <Roll live value={n(seat)} /></p>
              <dl className={s.meta}>
                <div><dt>Layer</dt><dd className="mono"><Roll live value={Math.floor(seat / EXPERTS) + 1} /></dd></div>
                <div><dt>Expert</dt><dd className="mono"><Roll live value={(seat % EXPERTS) + 1} /></dd></div>
                <div><dt>Called</dt><dd className="num">{calls ? <><Roll live value={n(mine)} /> times</> : '…'}</dd></div>
                <div><dt>Busier than</dt><dd className="num">{calls ? `${Math.floor(quieter * 100)}% of seats` : '…'}</dd></div>
                <div><dt>Held by</dt><dd>{by.length ? by.slice(0, 3).map((w, i) => <span key={w}>{i ? ', ' : ''}<a className="mono" href={`https://solscan.io/account/${w}`} target="_blank" rel="noreferrer">{short(w)}</a></span>) : 'nobody yet'}{by.length > 3 && ` and ${by.length - 3} more`}</dd></div>
              </dl>
              {is && (
                <>
                  <p className={s.label}>{favorite === null ? 'Called for a bit of everything' : <>Mostly called for <b style={{ color: subjectHue(favorite) }}>{spoken(is.names[favorite])}</b></>}</p>
                  <ul className={s.rates}>
                    {ranked.map((v) => <li key={v.name}><span>{v.name}</span><i><b style={{ width: `${v.rate * 100}%`, background: favorite === v.i ? subjectHue(v.i) : undefined }} /></i><em className="num">{pct(v.rate)}</em></li>)}
                  </ul>
                  <p className={`${s.quiet} ${s.tight}`}>The part of a subject’s words that called this seat, in our test texts.</p>
                </>
              )}
              <div className={s.acts}>
                <a href={`/seat/?seat=${seat}#claim`} className="btn btn-primary">Take this seat</a>
                <button type="button" className="btn btn-ghost" onClick={clear}>{subject === null ? 'All seats' : 'Back to the map'}</button>
              </div>
            </>
          )}
        </aside>
      </div>
      {calls && calls.total > 0 && <SeatLine counts={calls} since={since} holders={holders} choose={choose} />}
    </>
  );
}
