'use client';

// How often the node package was downloaded, as npm counts it. The page starts with the count it was built with and asks
// npm for the current one.
import { useEffect, useState } from 'react';
import built from '@/data/npm.json';
import { brand } from './brand';

export type Days = [day: string, downloads: number][];

/** npm lists today, and often yesterday, as zero until it has counted them. */
const counted = (days: Days): Days => days.slice(0, days.findLastIndex(([, n]) => n > 0) + 1);

let asked: Promise<Days> | null = null;
const ask = () => (asked ??= (async () => {
  const r = await fetch(`https://api.npmjs.org/downloads/range/${built[0][0]}:${new Date().toISOString().slice(0, 10)}/${brand.npm}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`npm said ${r.status}`);
  return counted(((await r.json()) as { downloads: { day: string; downloads: number }[] }).downloads.map((d) => [d.day, d.downloads]));
})());

export function useDownloads(): { days: Days; total: number } {
  const [days, setDays] = useState(built as Days);
  useEffect(() => {
    let here = true;
    ask().then((d) => { if (here && d.length >= built.length) setDays(d); }, () => {});
    return () => { here = false; };
  }, []);
  return { days, total: days.reduce((n, [, v]) => n + v, 0) };
}
