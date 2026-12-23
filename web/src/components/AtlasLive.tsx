'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasSeat } from '@/lib/claim';
import { getHolders, getStatus, type Holders, type Status } from '@/lib/floor';
import type { Dot } from '@/lib/ring';
import { spectrumRgba } from '@/lib/spectrum';
import type { Side } from './Atlas';
import s from './Atlas.module.css';
import { AtlasRing } from './AtlasRing';
import { Roll } from './Roll';

const LAYERS = 16, EXPERTS = 64, SEATS = LAYERS * EXPERTS;
const n = (v: number) => v.toLocaleString('en-US');
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

/** The live demo's model: how often each seat was called, counted by the floor, and who holds it, read from Solana. */
export function AtlasLive({ seat, choose, clear }: Side & { clear: () => void }) {
  const [calls, setCalls] = useState<NonNullable<Status['seatCalls']> | null>(null);
  const [held, setHeld] = useState<Holders | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    let alive = true;
    const pull = () => {
      if (document.hidden) return;
      getStatus(AbortSignal.timeout(8000)).then((v) => { if (alive) { setDown(!v.seatCalls); if (v.seatCalls) setCalls(v.seatCalls); } }, () => { if (alive) setDown(true); });
      getHolders('', AbortSignal.timeout(8000)).then((v) => { if (alive && v) setHeld(v); }, () => {});
    };
    pull();
    const t = setInterval(pull, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const holders = useMemo(() => {
    const maps = (held?.holders ?? []).map((h) => ({ wallet: h.wallet, map: Uint8Array.from(atob(h.map), (c) => c.charCodeAt(0)) }));
    return Array.from({ length: SEATS }, (_, i) => maps.flatMap((m) => (hasSeat(m.map, i) ? [m.wallet] : [])));
  }, [held]);
  const taken = useMemo(() => holders.filter((h) => h.length).length, [holders]);
  const most = useMemo(() => (calls ? calls.calls.reduce((best, c, i) => (c > calls.calls[best] ? i : best), 0) : 0), [calls]);
  const dot = useCallback<Dot>((id, room) => {
    const size = calls ? Math.sqrt(calls.calls[id] / Math.max(1, calls.calls[most])) : 0;
    return { r: 0.8 + (room - 0.8) * size, color: holders[id].length ? spectrumRgba((id % EXPERTS) / (EXPERTS - 1)) : 'rgba(146, 164, 190, 0.5)' };
  }, [calls, holders, most]);

  const by = seat === null ? [] : holders[seat], mine = seat === null || !calls ? 0 : calls.calls[seat];
  const quieter = calls ? calls.calls.filter((c) => c < mine).length / SEATS : 0;
  return (
    <div className={s.grid}>
      <AtlasRing rings={LAYERS} per={EXPERTS} seat={seat} choose={choose} dot={dot} label={`The live demo’s 1,024 seats, sized by how often each was called. ${n(taken)} have a holder.`} />
      <aside className={s.panel} aria-live="polite">
        {seat === null ? (
          <>
            <h3>The seats answering on our site</h3>
            <p>This is OLMoE 7B, the open model on the <Link href="/live/">live page</Link>. A bigger dot was called more often, counted since the server last started. A dot in color has a holder.</p>
            <dl className={s.meta}>
              <div><dt>Seats with a holder</dt><dd className="num">{held ? <Roll live value={n(taken)} /> : '…'} of 1,024</dd></div>
              <div><dt>Calls so far</dt><dd className="num">{calls ? <Roll live value={n(calls.total)} /> : '…'}</dd></div>
              <div><dt>Busiest seat</dt><dd className="num">{calls ? `${n(most)}, called ${n(calls.calls[most])} times` : '…'}</dd></div>
            </dl>
            <div className={s.acts}>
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
            <p className={s.quiet}>Which seats a wallet holds is written on Solana, one bit for each seat.</p>
            <div className={s.acts}>
              <a href={`/seat/?seat=${seat}#claim`} className="btn btn-primary">Take this seat</a>
              <button type="button" className="btn btn-ghost" onClick={clear}>All seats</button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
