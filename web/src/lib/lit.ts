// Keeping the screen on. A phone that goes dark neither reads its seats nor answers for them. An iPhone only lets a page
// ask after a tap, and then lets it ask again for as long as the page is open, so the taps that lead to a seat ask too.
import { useEffect, useState } from 'react';

type Lock = { release(): Promise<void>; addEventListener?(type: 'release', f: () => void): void };
export const canLight = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;
const ask = (): Promise<Lock | null> => (canLight() ? (navigator.wakeLock.request('screen') as Promise<Lock>).catch(() => null) : Promise.resolve(null));

/** Called from a tap, so that the page may keep the screen on later without one. */
export const mayLight = () => void ask().then((l) => l?.release());

/** Keeps the screen, and so the machine, from going to sleep, and says whether it is kept. The browser lets go whenever the page is hidden, so it is asked again. A browser that wanted a tap first is asked at the next one. */
export function useLit(on: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on) return;
    let off = false, lock: Lock | null = null, asking = false;
    const take = async () => {
      if (off || lock || asking || document.visibilityState !== 'visible') return;
      asking = true;
      const got = await ask();
      asking = false;
      if (off) return void got?.release();
      if (!got) return;
      lock = got;
      setHeld(true);
      got.addEventListener?.('release', () => { if (lock !== got) return; lock = null; setHeld(false); void take(); });
    };
    void take();
    document.addEventListener('visibilitychange', take);
    document.addEventListener('click', take, true);
    return () => { off = true; document.removeEventListener('visibilitychange', take); document.removeEventListener('click', take, true); const had = lock; lock = null; void had?.release(); setHeld(false); };
  }, [on]);
  return held;
}
