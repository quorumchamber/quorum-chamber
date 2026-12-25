'use client';

import { useEffect, useState } from 'react';
import { FLOOR } from '@/lib/floor';
import { makeKey, shareOf, type Share } from '@/lib/seatKey';
import { keptKey, signWith } from '@/lib/tabKey';
import s from './SeatKey.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const hide = (key: string) => `${key.slice(0, 8)}…${key.slice(-4)}`;
/** The floor counts an answer once it is over, so once in a while is enough. */
const LOOK_MS = 20_000;

/** The key a holder's own apps use: this browser made it with what it serves the seats with. */
export function SeatKey({ address }: { address: string }) {
  const [key, setKey] = useState(''), [share, setShare] = useState<Share | null | undefined>(), [copied, setCopied] = useState('');
  useEffect(() => {
    const ctl = new AbortController();
    let mine = '';
    const look = async () => {
      if (document.visibilityState !== 'visible' && mine) return;
      try {
        if (!mine) { const k = await keptKey(); if (!k || k.address !== address) return; mine = await makeKey(k.raw, signWith(k)); if (!ctl.signal.aborted) setKey(mine); }
        const got = await shareOf(FLOOR, mine, ctl.signal);
        if (!ctl.signal.aborted) setShare(got);
      } catch { /* the floor is asked again */ }
    };
    void look();
    const t = setInterval(() => void look(), LOOK_MS);
    return () => { ctl.abort(); clearInterval(t); };
  }, [address]);

  if (!key || share === undefined) return null;
  const copy = (name: string, text: string) => void navigator.clipboard.writeText(text).then(() => { setCopied(name); setTimeout(() => setCopied((c) => (c === name ? '' : c)), 1600); }, () => {});
  const rows: [string, string, string][] = [['Base URL', `${FLOOR}/v1`, `${FLOOR}/v1`], ['API key', hide(key), key], ...(share ? [['Model', share.model, share.model] as [string, string, string]] : [])];
  return (
    <div className={s.key}>
      <h4>Your key</h4>
      <p>{share
        ? <>Your {share.seats === 1 ? 'seat is' : `${n(share.seats)} seats are`} a share of the model, and it is yours to use: {n(share.day.tokens)} tokens a day, ahead of everybody without a seat. Put these into any app that takes an OpenAI base URL.</>
        : 'The demo is finding your seats on Solana. It takes about a minute, and then this key works in any app that takes an OpenAI base URL.'}</p>
      <dl className={s.rows}>
        {rows.map(([name, shown, text]) => (
          <div key={name} className={s.row}>
            <dt>{name}</dt><dd>{shown}</dd>
            <button type="button" className={s.copy} onClick={() => copy(name, text)} aria-label={`Copy the ${name}`}>{copied === name ? 'Copied' : 'Copy'}</button>
          </div>
        ))}
      </dl>
      {share && <div className={s.day}><progress value={Math.min(share.day.used, share.day.tokens)} max={share.day.tokens} aria-label="Used today" /><span className="num">{n(share.day.used)} of {n(share.day.tokens)} tokens used today</span></div>}
    </div>
  );
}
