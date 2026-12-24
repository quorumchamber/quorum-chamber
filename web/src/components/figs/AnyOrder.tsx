'use client';

import { useEffect, useState } from 'react';
import { add, asStored, shuffled, terms, weights16, type Terms } from '@/lib/order';
import { madeUpInput } from '@/lib/trial';
import s from './figs.module.css';

type Total = { fraction: string; whole: string };
const SHOWN = 6;

const total = (t: Terms, order: Uint16Array): Total => {
  const { fraction, whole } = add(t, order);
  return { fraction: fraction.toPrecision(9), whole: whole.toLocaleString('en-US') };
};
const kinds = (v: string[]) => new Set(v).size;

/** A total, with everything from the first digit that isn't like the first one's marked. */
function Digits({ value, like }: { value: string; like: string }) {
  let same = 0;
  while (same < value.length && value[same] === like[same]) same++;
  return <>{value.slice(0, same).replace('-', '−')}{same < value.length && <em>{value.slice(same)}</em>}</>;
}

export function AnyOrder() {
  const [parts, setParts] = useState<Terms | null>(null), [totals, setTotals] = useState<Total[]>([]);

  useEffect(() => {
    let here = true;
    void import('@/data/row-0').then(({ ROW }) => {
      if (!here) return;
      const bytes = Uint8Array.from(atob(ROW), (c) => c.charCodeAt(0)), t = terms(weights16(new Uint16Array(bytes.buffer)), madeUpInput());
      setParts(t);
      setTotals([total(t, asStored(t.wholes.length)), ...Array.from({ length: 3 }, () => total(t, shuffled(t.wholes.length)))]);
    });
    return () => { here = false; };
  }, []);

  const again = () => parts && setTotals((v) => [...v, total(parts, shuffled(parts.wholes.length))]);
  const all = totals.map((t, i) => ({ ...t, i })), last = [...all.slice(1).slice(1 - SHOWN).reverse(), ...all.slice(0, 1)];
  const column = (key: keyof Total, title: string, said: string) => {
    const n = kinds(totals.map((t) => t[key]));
    return (
      <div className={s.sums} data-same={totals.length > 0 && n === 1 ? '' : undefined}>
        <p className={s.sub}>{title}</p>
        <p className={s.said}>{said}</p>
        <ol>
          {Array.from({ length: SHOWN }, (_, k) => last[k]).map((t, k) => (
            <li key={t ? t.i : `none-${k}`}>{t ? <><span>{t.i === 0 ? 'As stored' : `Shuffle ${t.i}`}</span><b><Digits value={t[key]} like={totals[0][key]} /></b></> : <span>&nbsp;</span>}</li>
          ))}
        </ol>
        <p className={s.sumsSay} role="status">{totals.length ? <>Added {totals.length.toLocaleString('en-US')} ways, <strong>{n === 1 ? 'one total' : `${n} totals`}</strong></> : 'Adding'}</p>
      </div>
    );
  };
  return (
    <>
      <div className={s.cols}>
        {column('fraction', 'Fractions, the usual way', 'Every addition rounds, so the order leaves a mark.')}
        {column('whole', 'Whole numbers, a seat’s way', 'Nothing rounds, so the order leaves nothing.')}
      </div>
      <button type="button" className={`btn btn-ghost ${s.again}`} onClick={again} disabled={!parts}>Shuffle and add again</button>
    </>
  );
}
