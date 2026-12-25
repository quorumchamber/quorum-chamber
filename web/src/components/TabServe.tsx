'use client';

import { useEffect, useRef, useState } from 'react';
import { DEMO_MODEL } from '@/lib/chain';
import { WORTH } from '@/lib/payout';
import { collect, leave, type Serving } from '@/lib/serving';
import { canTell, tell, telling } from '@/lib/tell';
import { SeatPicture } from './SeatPicture';
import s from './TabServe.module.css';

const n = (v: bigint | number) => v.toLocaleString('en-US');
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
/** Micro USDC. Small sums keep the digits that say something. */
const usd = (micro: bigint) => (micro === 0n ? '$0' : `$${(Number(micro) / 1e6).toFixed(micro < 10_000n ? 6 : micro < 1_000_000n && micro % 10_000n ? 4 : 2)}`);

type Lock = { release(): Promise<void> };

/** Keeps the screen, and so the computer, from going to sleep. The browser lets go whenever the tab is hidden, so it is asked again. */
function useAwake(on: boolean) {
  const lock = useRef<Lock | null>(null);
  useEffect(() => {
    if (!on) return;
    let off = false;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      const got = await navigator.wakeLock.request('screen').catch(() => null);
      if (off) void got?.release(); else lock.current = got;
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => { off = true; document.removeEventListener('visibilitychange', take); void lock.current?.release(); lock.current = null; };
  }, [on]);
}

export function TabServe({ t, ticker }: { t: Serving; ticker: string }) {
  const [awake, setAwake] = useState(false), [phone, setPhone] = useState(false), [can, setCan] = useState(false), [hears, setHears] = useState<boolean | null>(null), [shown, setShown] = useState(false);
  const on = t.at === 'open' || t.at === 'connecting', count = t.seats.length, seats = `${n(count)} ${count === 1 ? 'seat' : 'seats'}`;
  // A phone goes dark after half a minute, and then it neither reads its seats nor answers for them. So it stays lit unless told otherwise, and every machine does while it reads.
  useAwake(t.at === 'loading' || (awake && on));
  // The first payout this tab sees brings the picture out by itself.
  const before = useRef<bigint | null>(null);
  useEffect(() => { if (!on) return; if (before.current === 0n && t.paid > 0n && t.model === DEMO_MODEL) setShown(true); before.current = t.paid; }, [on, t.paid, t.model]);
  useEffect(() => { const small = window.matchMedia('(pointer: coarse)').matches; setPhone(small); setAwake(small); setCan('wakeLock' in navigator); if (canTell()) setHears(telling()); }, []);
  // The tab says what it is doing, so that nobody closes it by mistake and the count shows from behind another tab.
  const open = t.at === 'open', doing = t.calls ? `${n(t.calls)} ${t.calls === 1n ? 'call' : 'calls'} answered` : `${seats} open`;
  useEffect(() => {
    if (!open) return;
    const was = document.title;
    return () => { document.title = was; };
  }, [open]);
  useEffect(() => { if (open) document.title = `${doing} | Quorum`; }, [open, doing]);

  if (t.at === 'off') return null;
  const head: Record<Exclude<Serving['at'], 'off'>, [string, string]> = {
    starting: ['Finding your seats', 'Reading what this browser holds from Solana.'],
    unread: ['Finding your seats', 'Solana did not answer just now. This tab keeps asking.'],
    waiting: ['Another tab has your seats', 'It is answering for them. Close it and this one takes over.'],
    loading: [`Reading your ${seats}`, 'The weights come from the model’s own files on Hugging Face, and are checked against Solana before this tab answers for them. This browser keeps them, so it happens once.' + (phone ? ' Keep this page in front until it is done.' : '')],
    connecting: [`Connecting your ${seats}`, 'The tab is reaching the relay. It keeps trying by itself.'],
    open: [`Your ${seats} ${count === 1 ? 'is' : 'are'} open in this tab`, phone ? `Calls reach it through the relay. Keep this page in front of you.${awake && can ? ' The screen stays on by itself.' : ''}` : 'Calls reach it through the relay. Keep the tab open, and pin it so the browser never puts it to sleep.'],
    moved: ['This browser holds no seats now', `The wallet ${short(t.wallet)} runs its seats somewhere else, or gave them back. Claim below to bring them here.`],
  };
  const [title, line] = head[t.at];
  return (
    <div className={`panel ${s.serve}`} data-at={t.at} aria-live="polite">
      <div className={s.head}>
        <span className={s.dot} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          <p>{line}</p>
        </div>
      </div>
      {t.at === 'loading' && (
        <>
          <div className={s.bar}><progress value={t.loaded} max={count} aria-label="Seats read" /><span className="num">{n(Math.floor(t.loaded))} of {n(count)}</span></div>
          <div className={s.acts}><button type="button" className={s.stop} onClick={() => void leave()} disabled={t.busy}>Stop here</button></div>
          {t.trouble && <p className="note" role="alert">{t.trouble}</p>}
        </>
      )}
      {on && (
        <>
          <dl className={s.sums}>
            <div><dt>Calls answered</dt><dd className="num">{n(t.calls)}</dd></div>
            <div><dt>Earned</dt><dd className="num">{usd(t.earned)}</dd></div>
            <div><dt>Paid to {short(t.wallet)}</dt><dd className="num">{usd(t.paid)}</dd></div>
          </dl>
          <div className={s.acts}>
            {t.due > 0n && <button type="button" className="btn btn-primary" onClick={() => void collect()} disabled={t.busy || t.due <= WORTH}>{t.busy ? 'Collecting' : `Collect ${usd(t.due)}`}</button>}
            {hears !== null && <button type="button" className="btn btn-ghost" aria-pressed={hears} onClick={() => void tell(!hears).then((on) => setHears(canTell() ? on : null))}>{hears ? 'You’ll hear when it pays' : 'Tell me when it pays'}</button>}
            {can && <button type="button" className="btn btn-ghost" aria-pressed={awake} onClick={() => setAwake(!awake)}>{awake ? 'Screen stays on' : 'Keep the screen on'}</button>}
            {t.model === DEMO_MODEL && <button type="button" className="btn btn-ghost" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Put the picture away' : t.paid > 0n ? 'Show off your pay' : 'Show off your seats'}</button>}
            <button type="button" className={s.stop} onClick={() => void leave(t.stay)} disabled={t.busy}>{t.stay ? `Stop and leave ${usd(t.due)}` : 'Stop here'}</button>
          </div>
          <p className="note" role={t.trouble ? 'alert' : undefined}>
            {t.dry ? <>This browser’s key needs about 0.005 SOL to pay for the payout. Send it to <span className={s.key}>{t.address}</span></>
              : t.trouble || (t.calls === 0n ? (t.model === DEMO_MODEL ? 'No calls yet. The first come within a minute or two: the live demo answers questions, and reads a book when there are none. We pay for each call, every ten minutes, once a cent is waiting.' : 'No calls yet. A seat is called when somebody asks the model and the answer passes through it. What it earns is paid out every ten minutes, once a cent is waiting.')
                : `Paid out every ten minutes, once a cent is waiting. Hold on to your ${ticker}: the program checks the balance each time.`)}
          </p>
          {shown && <SeatPicture key={t.paid > 0n ? 'paid' : 'seats'} className={s.pic} seats={t.seats} calls={Number(t.calls)} paid={Number(t.paid)} />}
        </>
      )}
    </div>
  );
}
