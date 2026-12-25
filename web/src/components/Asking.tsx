'use client';
// How many people the live chamber is answering at this moment, out of the hundred it has room for, and a link to bring more.
import { useEffect, useState } from 'react';
import { FLOOR } from '@/lib/floor';
import { step } from '@/lib/step';
import s from './Asking.module.css';

type Now = { now: number; places: number; most: number };
const EVERY = 4_000, LINK = 'https://quorumchamber.com/live/';

export function Asking() {
  const [x, setX] = useState<Now | null>(null);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    let over = false;
    const look = () => document.hidden || fetch(`${FLOOR}/v1/asking`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) }).then((r) => (r.ok ? r.json() : null), () => null).then((r: Now | null) => { if (!over && r?.places) setX(r); });
    void look();
    const id = setInterval(look, EVERY);
    return () => { over = true; clearInterval(id); };
  }, []);
  if (!x) return null;
  const invite = async () => {
    step('gather');
    if (navigator.share) return void navigator.share({ url: LINK }).catch(() => {});
    await navigator.clipboard.writeText(LINK).then(() => { setSent(true); window.setTimeout(() => setSent(false), 1800); }, () => {});
  };
  return (
    <div className={s.room} data-quiet={x.now < 2 || undefined}>
      <div className={s.row}>
        <p>
          {x.now > 1 ? <><b>{x.now} people</b> are asking right now. There is room for {x.places}.</> : <>Up to <b>{x.places} people</b> can ask at the same moment.</>}
          {x.most > 2 && ` The most so far is ${x.most}.`}
        </p>
        <button type="button" onClick={() => void invite()}>{sent ? 'Link copied' : 'Bring a group chat'}</button>
      </div>
      <div className={s.places} aria-hidden="true">{Array.from({ length: x.places }, (_, i) => <i key={i} data-on={i < x.now || undefined} />)}</div>
    </div>
  );
}
