'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Live } from '@/lib/live';
import { lends, makeKey, makePass, PASS_DAYS, shareOf, type Share } from '@/lib/seatKey';
import { step } from '@/lib/step';
import { keptKey, signWith } from '@/lib/tabKey';
import s from './SeatKey.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const hide = (key: string) => `${key.slice(0, 8)}…${key.slice(-4)}`;
/** The floor counts an answer once it is over, so once in a while is enough. */
const LOOK_MS = 20_000;

/** The key a holder's own apps use: this browser made it with what it serves the seats with. */
export function SeatKey({ address, live }: { address: string; live: Live }) {
  const [key, setKey] = useState(''), [share, setShare] = useState<Share | null | undefined>(), [copied, setCopied] = useState('');
  useEffect(() => {
    const ctl = new AbortController();
    let mine = '';
    const look = async () => {
      if (document.visibilityState !== 'visible' && mine) return;
      try {
        if (!mine) { const k = await keptKey(); if (!k || k.address !== address) return; mine = await makeKey(k.raw, signWith(k)); if (!ctl.signal.aborted) setKey(mine); }
        const got = await shareOf(live.floor, mine, ctl.signal);
        if (!ctl.signal.aborted) setShare(got);
      } catch { /* the floor is asked again */ }
    };
    void look();
    const t = setInterval(() => void look(), LOOK_MS);
    return () => { ctl.abort(); clearInterval(t); };
  }, [address, live]);

  if (!key || share === undefined) return null;
  /** Each friend gets a link of their own, told apart by the second it was made, so what they use is counted by itself. */
  const lend = async () => {
    const k = await keptKey();
    if (!k || !share) return;
    const pass = await makePass(k.raw, signWith(k), { tokens: lends(share.day.tokens), number: Math.floor(Date.now() / 1000) & 65_535 });
    step('lent');
    copy('friend', `${window.location.origin}${live.page}friend/#${pass}`);
  };
  const copy = (name: string, text: string) => void navigator.clipboard.writeText(text).then(() => { setCopied(name); setTimeout(() => setCopied((c) => (c === name ? '' : c)), 1600); }, () => {});
  const rows: [string, string, string][] = [['Base URL', live.api, live.api], ['API key', hide(key), key], ...(share ? [['Model', share.model, share.model] as [string, string, string]] : [])];
  return (
    <div className={s.key}>
      <h4>Your key</h4>
      <p>{share
        ? <>Your {share.seats === 1 ? 'seat is' : `${n(share.seats)} seats are`} a share of the model, and it is yours to use: {n(share.day.tokens)} tokens a day, ahead of everybody without a seat. {live.page && <>What you ask on <Link href={live.page}>the live page</Link> from this browser goes first already. </>}For your own apps, put these into any that takes an OpenAI base URL.</>
        : 'The model’s floor is finding your seats on Solana. It takes about a minute, and then this key works in any app that takes an OpenAI base URL.'}</p>
      <dl className={s.rows}>
        {rows.map(([name, shown, text]) => (
          <div key={name} className={s.row}>
            <dt>{name}</dt><dd>{shown}</dd>
            <button type="button" className={s.copy} onClick={() => copy(name, text)} aria-label={`Copy the ${name}`}>{copied === name ? 'Copied' : 'Copy'}</button>
          </div>
        ))}
      </dl>
      {share && <div className={s.day}><progress value={Math.min(share.day.used, share.day.tokens)} max={share.day.tokens} aria-label="Used today" /><span className="num">{n(share.day.used)} of {n(share.day.tokens)} tokens used today</span></div>}
      {share && live.page && (
        <div className={s.friend}>
          <h4>Let a friend in</h4>
          <p>They open your link and ask on the live page, ahead of the line and with no wallet. A link lends {n(lends(share.day.tokens))} tokens a day of your share and lasts {PASS_DAYS} days.{!!share.friends?.asked && <> <b className="num">{share.friends.asked === 1 ? 'One friend' : `${n(share.friends.asked)} friends`} used {n(share.friends.used)} of it today.</b></>}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void lend()}>{copied === 'friend' ? 'Link copied, send it to one friend' : 'Copy a link for a friend'}</button>
          <p className="note">Anyone with the link can look up which wallet holds the seats.</p>
        </div>
      )}
    </div>
  );
}
