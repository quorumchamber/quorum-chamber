'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { bytes, standing, walletKey, type Standing } from '@/lib/chain';
import { hasSeat } from '@/lib/claim';
import { getHolders } from '@/lib/floor';
import { GLM } from '@/lib/glm';
import { seatXY, type Geometry } from '@/lib/hemi';
import { reducedMotion } from '@/lib/seen';
import { spectrumRgba } from '@/lib/spectrum';
import { SeatPicture } from './SeatPicture';
import s from './WalletSeats.module.css';

type State = { at: 'idle' } | { at: 'busy' } | { at: 'done'; who: string; r: Standing } | { at: 'error'; why: string };

/** The seats of the live demo's model a wallet holds, on whatever machine it runs them. */
type Mine = { who: string; seats: number[]; calls: number; paid: number };

const n = (v: number) => v.toLocaleString('en-US');
const FILL_MS = 1100;

/** Rows fill from the outermost layer in, the order a wallet would claim whole layers. */
const rankOf = (ring: number, i: number) => (GLM.sparse - 1 - ring) * GLM.experts + i;

function paint(c: HTMLCanvasElement, lit: number) {
  const rect = c.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  const r1 = Math.min(rect.width / 2 - 4, rect.height - 14);
  const g: Geometry = { cx: rect.width / 2, cy: rect.height - 8, r0: r1 * 0.42, r1, rings: GLM.sparse, perRing: GLM.experts };
  const dot = Math.max(0.7, r1 / 330);
  for (let i = 0; i < GLM.experts; i++) {
    const on = spectrumRgba(i / (GLM.experts - 1));
    for (let ring = 0; ring < GLM.sparse; ring++) {
      const hit = rankOf(ring, i) < lit;
      const [x, y] = seatXY(g, ring, i);
      const d = hit ? dot * 1.25 : dot;
      ctx.fillStyle = hit ? on : 'rgba(206, 224, 255, 0.17)';
      ctx.beginPath();
      ctx.arc(x, y, d, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function WalletSeats({ mint, ticker }: { mint: string; ticker: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const count = useRef<HTMLElement>(null);
  const lit = useRef(0);
  const frame = useRef(0);
  const ask = useRef<AbortController | null>(null);
  const [text, setText] = useState('');
  const [st, setSt] = useState<State>({ at: 'idle' });
  const [mine, setMine] = useState<Mine | null>(null);
  const [shown, setShown] = useState(false);

  const fillTo = useCallback((to: number) => {
    cancelAnimationFrame(frame.current);
    const c = cv.current;
    if (!c) return;
    const show = (v: number) => {
      lit.current = v;
      paint(c, v);
      if (count.current) count.current.textContent = n(v);
    };
    const from = lit.current, t0 = performance.now();
    if (reducedMotion() || from === to) { show(to); return; }
    const tick = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / FILL_MS));
      show(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const ro = new ResizeObserver(() => paint(c, lit.current));
    ro.observe(c);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); ask.current?.abort(); };
  }, []);

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    const who = text.trim();
    setMine(null);
    setShown(false);
    const key = walletKey(who);
    if (!key) { setSt({ at: 'error', why: 'That is not a Solana wallet address. It is 32 to 44 letters and digits.' }); fillTo(0); return; }
    ask.current?.abort();
    const ctl = new AbortController();
    ask.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 12_000);
    setSt({ at: 'busy' });
    // Only for the picture, so nothing is said when the demo's server is busy.
    void getHolders(who, ctl.signal).then((list) => {
      const h = list?.holders.find((x) => x.wallet === who);
      if (!h || ask.current !== ctl) return;
      const map = bytes(h.map);
      setMine({ who, seats: [...Array(list!.seats).keys()].filter((i) => hasSeat(map, i)), calls: Number(h.calls), paid: Number(h.cashedMicro) });
    }, () => {});
    try {
      const r = await standing(key, mint, ctl.signal);
      if (ask.current !== ctl) return;
      setSt({ at: 'done', who, r });
      fillTo(Math.min(GLM.seats, Math.floor(r.held / r.perSeat)));
    } catch {
      if (ask.current === ctl) setSt({ at: 'error', why: 'Solana did not answer just now. Try again in a moment.' });
    } finally {
      clearTimeout(timer);
    }
  };

  const r = st.at === 'done' ? st.r : null;
  const backs = r ? Math.floor(r.held / r.perSeat) : 0;
  const seats = Math.min(GLM.seats, backs);
  const gb = (seats * GLM.expertMB) / 1000;

  return (<>
    <div className={`panel ${s.box}`}>
      <div className={s.left}>
        <form onSubmit={check} className={s.form}>
          <label htmlFor="wallet-q">Solana wallet address</label>
          <div className={s.row}>
            <input id="wallet-q" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste an address" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="wallet-note" />
            <button type="submit" className="btn btn-primary" disabled={st.at === 'busy' || !text.trim()}>{st.at === 'busy' ? 'Reading' : 'Check'}</button>
          </div>
        </form>
        <dl className={s.facts} aria-live="polite">
          <div><dt>{ticker} held</dt><dd className="num">{r ? n(r.held) : <span className={s.none}>0</span>}</dd></div>
          <div><dt>Memory needed</dt><dd className="num">{r ? `${gb === 0 ? '0' : gb < 10 ? gb.toFixed(1) : n(Math.round(gb))} GB` : <span className={s.none}>0 GB</span>}</dd></div>
          <div><dt>Front bench minimum</dt><dd className={s.word}>{r ? (r.held >= r.frontMin ? 'Cleared' : `${n(r.frontMin - r.held)} short`) : <span className={s.none}>Not checked</span>}</dd></div>
          <div><dt>Seats held today</dt><dd className={s.word}>{r ? (r.seated ? `${n(r.seated)} ${r.seated === 1 ? 'seat' : 'seats'}` : 'None claimed yet') : <span className={s.none}>Not checked</span>}</dd></div>
        </dl>
        {r && mine && <button type="button" className={`btn btn-ghost ${s.show}`} aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Put the picture away' : 'Show off your seats'}</button>}
        <p id="wallet-note" className={`note ${s.note} ${st.at === 'error' ? s.bad : ''}`} role={st.at === 'error' ? 'alert' : undefined}>
          {st.at === 'error'
            ? st.why
            : 'Read from the program and the wallet’s token account, straight from your browser. An address is all it needs, so never paste a key here.'}
        </p>
      </div>
      <figure className={s.fig}>
        <canvas ref={cv} role="img" aria-label={r ? `${n(seats)} of 19,200 seats lit` : 'All 19,200 seats of GLM-5.2, none lit'} />
        <figcaption>
          <b ref={count} className="num">0</b>
          <span><i>of 19,200 </i>seats backed</span>
        </figcaption>
      </figure>
    </div>
    {r && mine && shown && <SeatPicture key={mine.who} className={`panel ${s.pic}`} seats={mine.seats} calls={mine.calls} paid={mine.paid} />}
  </>);
}
