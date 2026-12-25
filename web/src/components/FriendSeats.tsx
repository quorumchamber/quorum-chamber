'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DEMO_MODEL } from '@/lib/chain';
import { dropPass, friendPass, passSays, takePass } from '@/lib/friendPass';
import { FLOOR } from '@/lib/floor';
import { shareOf, type Share } from '@/lib/seatKey';
import { seatPass } from '@/lib/seatPass';
import { step } from '@/lib/step';
import s from './FriendSeats.module.css';

const n = (v: number) => v.toLocaleString('en-US');

/** What a friend lent, when their link opened the page. */
export function FriendSeats() {
  const [pass, setPass] = useState(''), [share, setShare] = useState<Share | null | undefined>(), [left, setLeft] = useState(false);
  const [bad, setBad] = useState<'old' | 'broken'>();
  useEffect(() => {
    const came = takePass();
    if (came === 'taken') step('borrowed');
    else if (came) return setBad(came);
    // Somebody with seats of their own open here asks on those.
    void seatPass(DEMO_MODEL).then((own) => { if (!own) setPass(friendPass() ?? ''); });
  }, []);
  useEffect(() => {
    if (!pass) return;
    const ctl = new AbortController(), look = () => void shareOf(FLOOR, pass, ctl.signal).then(setShare, (e: Error) => { if (e.message === 'floor 401') { dropPass(); setBad('broken'); } });
    look();
    window.addEventListener('quorum-answered', look);
    return () => { ctl.abort(); window.removeEventListener('quorum-answered', look); };
  }, [pass]);

  if (bad && !left) return (
    <aside className={`panel ${s.box}`} aria-live="polite">
      <div>
        <h2>{bad === 'old' ? 'That link has run out' : 'Part of that link is missing'}</h2>
        <p>{bad === 'old' ? 'Links from a friend are good for a week, and they can make you another.' : 'Ask your friend to copy it again, all of it.'} You can ask below all the same, in line with everybody.</p>
      </div>
      <p className={s.acts}><Link className="link" href="/seat/">Take seats of your own</Link><button type="button" onClick={() => setLeft(true)}>Close</button></p>
    </aside>
  );
  const says = pass ? passSays(pass) : null;
  if (!says || share === undefined || left) return null;
  const last = new Date(says.until * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  const out = share?.day.left === 0;
  return (
    <aside className={`panel ${s.box}`} aria-live="polite">
      <div>
        <h2>{!share ? 'Your friend’s seats are closed right now' : out ? 'That was your friend’s part for today' : share.seats === 1 ? 'You’re here on a friend’s seat' : `You’re here on a friend’s ${n(share.seats)} seats`}</h2>
        <p>{!share
          ? 'You can ask all the same, in line with everybody. When their seats open again, you go first.'
          : out
            ? 'You can keep asking, in line with everybody. Tomorrow you go first again.'
            : `Ask below and you go ahead of the line. They lent you ${n(share.day.tokens)} tokens a day until ${last}, and a question with its answer takes around 250.`}</p>
      </div>
      {share && <div className={s.day}><progress value={Math.min(share.day.used, share.day.tokens)} max={share.day.tokens} aria-label="Used today" /><span className="num">{n(share.day.used)} of {n(share.day.tokens)} used today</span></div>}
      <p className={s.acts}><Link className="link" href="/seat/">Take seats of your own</Link><button type="button" onClick={() => { dropPass(); setLeft(true); }}>Ask without them</button></p>
    </aside>
  );
}
