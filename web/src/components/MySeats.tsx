'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { brand } from '@/lib/brand';
import type { Serving } from '@/lib/serving';
import s from './MySeats.module.css';

const n = (v: bigint | number) => v.toLocaleString('en-US');

/** Whether this browser ever kept anything, without making an empty store for everybody who only visits. */
async function kept(): Promise<boolean> {
  if (!('indexedDB' in window) || !navigator.locks) return false;
  if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === 'quorum')) return false;
  return !!(await (await import('@/lib/tabKey')).keptKey())?.wallet;
}

/** Opens a holder's seats again on whatever page they come back to, and says so in a corner. Nobody else loads any of it. */
export function MySeats() {
  const path = usePathname(), [t, setT] = useState<Serving | null>(null);
  useEffect(() => {
    if (!brand.mint) return;
    let off = false, stop = () => {};
    const start = async () => {
      const [{ resume, serving }, { follow }] = await Promise.all([import('@/lib/serving'), import('@/lib/tell')]);
      if (off) return;
      const drop = serving.watch(() => setT(serving.get())), quiet = follow(serving);
      stop = () => { drop(); quiet(); };
      setT(serving.get());
      if (serving.get().at === 'off') void resume(brand.mint!);
    };
    // Seats claimed on this visit are followed too, from the moment there are any.
    const claimed = () => { window.removeEventListener('quorum-seats', claimed); void start(); };
    void kept().then((yes) => { if (off) return; if (yes) void start(); else window.addEventListener('quorum-seats', claimed); }, () => {});
    return () => { off = true; window.removeEventListener('quorum-seats', claimed); stop(); };
  }, []);

  if (!t || path.startsWith('/seat') || path.startsWith('/press') || !['open', 'connecting', 'loading'].includes(t.at)) return null;
  const count = t.seats.length, seats = `${n(count)} ${count === 1 ? 'seat' : 'seats'}`;
  return (
    <Link href="/seat/#claim" className={s.mine} data-at={t.at} aria-live="polite">
      <span className={s.dot} aria-hidden="true" />
      {t.at === 'open' ? <>Your {seats} {count === 1 ? 'is' : 'are'} open{t.calls > 0n && <span className={s.more}>{n(t.calls)} {t.calls === 1n ? 'call' : 'calls'}</span>}</> : t.at === 'loading' ? `Reading your ${seats}` : `Connecting your ${seats}`}
    </Link>
  );
}
