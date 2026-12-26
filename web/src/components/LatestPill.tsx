'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { LATEST, latestAt } from '@/lib/latest';
import { step } from '@/lib/step';
import s from './LatestPill.module.css';

const listen = (changed: () => void) => { const t = setInterval(changed, 60_000); return () => clearInterval(t); };

/** The way on for somebody who comes from a post: to the page it was about. */
export function LatestPill() {
  const is = useSyncExternalStore(listen, () => latestAt(Date.now()), () => LATEST[LATEST.length - 1]);
  return (
    <Link href={is.href} className={s.pill} onClick={() => step('latest')}>
      <span className={s.lead}>Latest post</span>
      <span className={s.text}>{is.text}</span>
      <span className={s.arr} aria-hidden="true">→</span>
    </Link>
  );
}
