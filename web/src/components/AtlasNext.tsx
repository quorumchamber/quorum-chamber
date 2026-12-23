'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { GLM } from '@/lib/glm';
import { kin, likeness, type Kin } from '@/lib/glmSeats';
import type { Dot } from '@/lib/ring';
import { spectrumRgba } from '@/lib/spectrum';
import type { Side } from './Atlas';
import s from './Atlas.module.css';
import { AtlasRing } from './AtlasRing';
import { Roll } from './Roll';

const n = (v: number) => v.toLocaleString('en-US');

/** GLM-5.4 next to GLM-5.2: whether each seat still has the expert it had, and how much training changed it. */
export function AtlasNext({ seat, choose, clear }: Side & { clear: () => void }) {
  const [is, setIs] = useState<Kin | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { let alive = true; kin().then((v) => { if (alive) setIs(v); }, () => { if (alive) setFailed(true); }); return () => { alive = false; }; }, []);

  // 0 for the seat that stayed closest to its old self, 1 for the one that changed most
  const rank = useMemo(() => {
    if (!is) return null;
    const order = Array.from(is.own.keys()).sort((a, b) => is.own[b] - is.own[a]), out = new Float32Array(GLM.seats);
    order.forEach((id, i) => { out[id] = i / GLM.seats; });
    return { out, most: order[order.length - 1] };
  }, [is]);
  const dot = useCallback<Dot>((id, room) => ({ r: room * (rank ? 1.12 : 0.6), color: rank ? spectrumRgba(1 - rank.out[id], 0.86) : 'rgba(146, 164, 190, 0.4)' }), [rank]);

  return (
    <div className={s.grid}>
      <AtlasRing rings={GLM.sparse} per={GLM.experts} seat={seat} choose={choose} dot={dot} label="All 19,200 seats of GLM-5.4, colored by how much each expert changed from the one GLM-5.2 has in the same seat." />
      <aside className={s.panel} aria-live="polite">
        {seat === null ? (
          <>
            <h3>New model, same seats</h3>
            <p>For each expert of GLM-5.2, we looked for its closest match among the 256 in the same layer of GLM-5.4. Every time, it was the one with the same number.</p>
            <dl className={s.meta}>
              <div><dt>Kept their number</dt><dd className="num">19,200 of 19,200</dd></div>
              <div><dt>Match with the old expert</dt><dd className="num">0.987</dd></div>
              <div><dt>Match with the next closest</dt><dd className="num">0.275</dd></div>
            </dl>
            <p className={s.key}><span>Changed least</span><i aria-hidden="true" /><span>Changed most</span></p>
            <div className={s.acts}><button type="button" className="btn btn-ghost" onClick={() => rank && choose(rank.most, true)} disabled={!rank}>Changed most</button></div>
            <p className={s.quiet}>{failed ? 'Could not load the seats. Reload the page to try again.' : 'Match is cosine similarity between the two models’ entries for an expert in the table that decides who gets called, where 1 is identical. Both numbers are medians.'}</p>
          </>
        ) : (
          <>
            <p className={s.seatNo}>Seat <Roll live value={n(seat)} /></p>
            <dl className={s.meta}>
              <div><dt>Layer</dt><dd className="mono"><Roll live value={GLM.dense + Math.floor(seat / GLM.experts)} /></dd></div>
              <div><dt>Expert</dt><dd className="mono"><Roll live value={seat % GLM.experts} /></dd></div>
              <div><dt>Match with the old expert</dt><dd className="num">{is ? likeness(is.own[seat]).toFixed(3) : '…'}</dd></div>
              <div><dt>Match with the next closest</dt><dd className="num">{is ? likeness(is.other[seat]).toFixed(3) : '…'}</dd></div>
              <div><dt>Changed more than</dt><dd className="num">{rank ? `${Math.floor(rank.out[seat] * 100)}% of seats` : '…'}</dd></div>
            </dl>
            <p className={s.quiet}>Both models have the same expert in this seat. The match shows how far training has moved it.</p>
            <div className={s.acts}><button type="button" className="btn btn-ghost" onClick={clear}>All seats</button></div>
          </>
        )}
      </aside>
    </div>
  );
}
