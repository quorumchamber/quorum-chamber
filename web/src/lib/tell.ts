// What a browser with seats says out loud while its tab is behind others: the first call, money landing, and a lost line.
import type { Serving } from './serving';

export type News = { title: string; body: string };
type Seen = Pick<Serving, 'at' | 'calls' | 'paid' | 'wallet'>;

/** How long the line may be gone before it is worth saying. The relay itself comes back in about a minute. */
export const QUIET_MS = 180_000;
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(micro % 10_000n ? 4 : 2)}`;
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

/** What changed between two looks that its owner would want to know. */
export function news(was: Seen, is: Seen): News | null {
  if (is.wallet !== was.wallet || was.at !== 'open') return null;
  if (is.paid > was.paid) return { title: `${usd(is.paid - was.paid)} landed in your wallet`, body: `${short(is.wallet)} has been paid ${usd(is.paid)} for its seats so far.` };
  if (was.calls === 0n && is.calls > 0n) return { title: 'Your seats just answered their first call', body: 'Keep the tab open and they go on answering.' };
  return null;
}

export const quiet = (seats: number): News => ({
  title: seats === 1 ? 'Your seat went quiet' : `Your ${seats.toLocaleString('en-US')} seats went quiet`,
  body: 'This tab lost its connection and keeps trying. Check that the computer is online.',
});

const KEY = 'quorum-tell';
/** Android only shows notes sent by a service worker, so there it is not offered. */
export const canTell = () => typeof Notification !== 'undefined' && !/Android/i.test(navigator.userAgent) && Notification.permission !== 'denied';
export const telling = () => canTell() && Notification.permission === 'granted' && localStorage.getItem(KEY) === '1';

/** Turns it on, which asks the browser the first time, or off. Resolves to what it is now. */
export async function tell(on: boolean): Promise<boolean> {
  if (on && Notification.permission !== 'granted') await Notification.requestPermission();
  localStorage.setItem(KEY, on ? '1' : '0');
  return telling();
}

function say(n: News) {
  if (!telling()) return;
  try {
    const note = new Notification(n.title, { body: n.body, icon: '/seats.png', tag: 'quorum-seats' });
    note.onclick = () => { window.focus(); note.close(); };
  } catch { /* a browser that has the name and not the thing */ }
}

/** Follows the seats of this browser and says what is new. Returns how to stop. */
export function follow(serving: { get: () => Serving; watch: (f: () => void) => () => void }): () => void {
  let was = serving.get(), gone: ReturnType<typeof setTimeout> | undefined;
  const off = serving.watch(() => {
    const is = serving.get(), n = news(was, is);
    if (n) say(n);
    if (was.at === 'open' && is.at === 'connecting') gone = setTimeout(() => say(quiet(is.seats.length)), QUIET_MS);
    else if (is.at !== 'connecting') clearTimeout(gone);
    was = is;
  });
  return () => { off(); clearTimeout(gone); };
}
