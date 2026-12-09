'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getStatus } from '@/lib/floor';
import s from './LivePill.module.css';

export function LivePill() {
  const [checked, setChecked] = useState<number | null>(null);
  const [ready, setReady] = useState(true);
  useEffect(() => {
    let alive = true;
    getStatus(AbortSignal.timeout(8000))
      .then((v) => { if (alive) { setReady(v.phase === 'ready'); setChecked(v.audit.checked); } })
      .catch(() => alive && setReady(false));
    return () => { alive = false; };
  }, []);
  return (
    <Link href="/live/" className={s.pill}>
      <span className={`${s.dot} ${ready ? '' : s.off}`} />
      <span className={s.text}>
        <b>Live</b> A real 7B model, split across six machines
        {checked !== null && checked > 0 && <span className={s.more}> · {checked.toLocaleString('en-US')} answers checked, all identical</span>}
      </span>
      <span className={s.arr} aria-hidden="true">→</span>
    </Link>
  );
}
