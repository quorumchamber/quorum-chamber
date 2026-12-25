'use client';

import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import { phoneLink, signedFor } from '@/lib/byPhone';
import type { Live } from '@/lib/live';
import { resume, type Serving } from '@/lib/serving';
import { keptKey, ownKey, serveFor } from '@/lib/tabKey';
import s from './ScanToSign.module.css';

const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
const LOOK_MS = 5_000;

function Code({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const q = encode(text, { ecc: 'M', border: 0 });
    return { size: q.size, path: q.data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('') };
  }, [text]);
  return <svg className={s.code} viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label="A code that opens this claim on your phone" shapeRendering="crispEdges"><path d={path} /></svg>;
}

/** Seats for this tab, signed for by a wallet on a phone. It shows this browser's key and waits for the chain to name it. */
export function ScanToSign({ mint, tab, live, seat, subject, back }: { mint: string; tab: Serving; live: Live; seat: number | null; subject: string; back: (() => void) | null }) {
  const [key, setKey] = useState(''), [left, setLeft] = useState(''), [copied, setCopied] = useState(false);
  const idle = tab.at === 'off' || tab.at === 'moved';
  useEffect(() => { void ownKey().then((k) => setKey(k.address)); }, []);

  const start = async (wallet: string) => { await serveFor(wallet, live.id); void resume(mint, true); };
  useEffect(() => {
    if (!key || !idle) return;
    const ctl = new AbortController();
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const found = await signedFor(key, live, ctl.signal).catch(() => []), was = (await keptKey())?.left;
      if (ctl.signal.aborted || !found.length) return;
      // Seats that were stopped here on purpose wait for a word. Anyone else's were signed for just now.
      const wallet = found.find((w) => w !== was);
      if (!wallet) return setLeft(found[0]);
      ctl.abort();
      await serveFor(wallet, live.id);
      void resume(mint, true);
    };
    void look();
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => { ctl.abort(); clearInterval(timer); };
  }, [key, idle, mint, live]);

  if (!key) return null;
  const link = phoneLink(key, live.id, seat, subject);
  return (
    <div className={s.scan}>
      <Code text={link} />
      <div className={s.how}>
        <ol>
          <li>Point your phone’s camera at this.</li>
          <li>Choose seats and sign there, in the wallet that holds the token.</li>
          <li>{idle ? 'This tab starts answering for them within a minute. Keep it open.' : `This tab answers for ${short(tab.wallet)} now. To change how many, sign again and it follows within five minutes.`}</li>
        </ol>
        <p className="note">Both screens should show the key <span className={s.key}>{short(key)}</span>.</p>
        <p className={s.acts}>
          {idle && left && <button type="button" onClick={() => void start(left)}>Start again for {short(left)}</button>}
          <button type="button" onClick={() => void navigator.clipboard.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); })}>{copied ? 'Copied' : 'Copy the link'}</button>
          {back && <button type="button" onClick={back}>Use a wallet here</button>}
        </p>
      </div>
    </div>
  );
}
