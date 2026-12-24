'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getStatus } from '@/lib/floor';
import s from './LivePill.module.css';

export function LivePill() {
  const [audit, setAudit] = useState<{ checked: number; identical: number } | null>(null);
  const [ready, setReady] = useState(true);
  useEffect(() => {
    let alive = true;
    getStatus(AbortSignal.timeout(8000))
      .then((v) => { if (alive) { setReady(v.phase === 'ready'); setAudit(v.audit); } })
      .catch(() => alive && setReady(false));
    return () => { alive = false; };
  }, []);
  return (
    <Link href="/live/" className={s.pill}>
      <span className={`${s.dot} ${ready ? '' : s.off}`} />
      <span className={s.text}>
        <b>Live</b> A real 7B model, split across six machines
        {audit !== null && audit.checked > 0 && <span className={s.more}> · {audit.checked.toLocaleString('en-US')} calls checked, {audit.identical === audit.checked ? 'all' : audit.identical.toLocaleString('en-US')} identical</span>}
      </span>
      <span className={s.arr} aria-hidden="true">→</span>
    </Link>
  );
}
