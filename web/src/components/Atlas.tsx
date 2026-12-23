'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { callsByWord, run, seatFacts, wholeWords, wordsOf, type SeatFacts } from '@/lib/glmSeats';
import { orbitHit, orbitXY, type Orbit } from '@/lib/hemi';
import { R } from '@/lib/rehearsal';
import { onSeen } from '@/lib/seen';
import { spectrumRgba } from '@/lib/spectrum';
import s from './Atlas.module.css';
import { GlmMap, wordHue } from './GlmMap';
import { Roll } from './Roll';

type Mode = 'glm' | 'toy';
const TOY = { rings: R.model.layers - R.model.dense, per: R.model.experts, dense: R.model.dense, seats: R.model.seats };
const SEATS: Record<Mode, number> = { glm: GLM.seats, toy: TOY.seats };
const n = (v: number) => v.toLocaleString('en-US');

export function Atlas() {
  const [mode, setMode] = useState<Mode>('glm');
  const [seat, setSeat] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const held = useRef(false);

  const choose = useCallback((id: number, hold: boolean) => {
    if (!hold && held.current) return;
    setSeat((was) => { held.current = hold && !(held.current && was === id); return id; });
  }, []);
  const show = (m: Mode) => { setMode(m); setSeat(null); held.current = false; };
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(query.replace(/[^0-9]/g, ''));
    if (query.trim() !== '' && id < SEATS[mode]) { held.current = false; choose(id, true); }
  };

  return (
    <div className={s.atlas}>
      <div className={s.bar}>
        <div className={s.modes} role="tablist" aria-label="Chamber">
          <button role="tab" aria-selected={mode === 'glm'} className={mode === 'glm' ? s.on : ''} onClick={() => show('glm')}>GLM-5.2<span className={s.extra}> · 19,200 seats</span></button>
          <button role="tab" aria-selected={mode === 'toy'} className={mode === 'toy' ? s.on : ''} onClick={() => show('toy')}>Rehearsal<span className={s.extra}> · 80 seats</span></button>
        </div>
        <form onSubmit={go} className={s.find}>
          <label htmlFor="seat-q" className="sr-only">Find a seat</label>
          <input id="seat-q" inputMode="numeric" placeholder={`Seat 0–${n(SEATS[mode] - 1)}`} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn btn-ghost" type="submit">Find</button>
        </form>
      </div>
      {mode === 'glm' ? <Glm seat={seat} choose={choose} clear={() => { setSeat(null); held.current = false; }} /> : <Rehearsal seat={seat} choose={choose} />}
    </div>
  );
}

type Side = { seat: number | null; choose: (id: number, hold: boolean) => void };

const ones = (v: number) => { let k = 0; for (; v; v &= v - 1) k++; return k; };

function Glm({ seat, choose, clear }: Side & { clear: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [play, setPlay] = useState(0);
  const [facts, setFacts] = useState<{ seat: number; is: SeatFacts | null } | null>(null);
  const { words, answered, busiest } = useMemo(() => {
    const w = wordsOf(callsByWord());
    return { words: w, answered: w.reduce((a, b) => a + (b ? 1 : 0), 0), busiest: w.reduce((best, b, id) => (ones(b) > ones(w[best]) ? id : best), 0) };
  }, []);

  useEffect(() => (box.current ? onSeen(box.current, () => setPlay(1)) : undefined), []);
  useEffect(() => {
    if (seat === null) return;
    let gone = false;
    const wait = setTimeout(() => { seatFacts(seat).then((is) => { if (!gone) setFacts({ seat, is }); }, () => { if (!gone) setFacts({ seat, is: null }); }); }, 90);
    return () => { gone = true; clearTimeout(wait); };
  }, [seat]);

  const mine = facts?.seat === seat ? facts : null, bits = seat === null ? 0 : words[seat];
  const called = [...new Map(wholeWords.flatMap((w, i) => (bits & (1 << i) ? [[w, i] as const] : []))).entries()];
  return (
    <div className={s.grid} ref={box}>
      <GlmMap seat={seat} onSeat={choose} play={play} />
      <aside className={s.panel} aria-live="polite">
        {seat === null ? (
          <>
            <h3>One sentence, {n(answered)} seats</h3>
            <p>GLM-5.2 read the line below. For each piece of it, all 75 layers called 8 experts, and a packed seat answered every call. Those are the lit dots, from the first layer in the middle to the last at the edge.</p>
            <p className={s.said}>{run.words.map((w, i) => <span key={i} style={{ color: wordHue(i) }}>{w}</span>)} <b>{run.seats.word.trim()}</b></p>
            <div className={s.acts}>
              <button type="button" className="btn btn-ghost" onClick={() => setPlay((k) => k + 1)}>Play it again</button>
              <button type="button" className="btn btn-ghost" onClick={() => choose(busiest, true)}>Busiest seat</button>
            </div>
            <p className={s.quiet}>Point at a dot to see its seat. Click to keep it. The two marker tokens in front of the sentence called {n(run.distinct - answered)} seats more.</p>
          </>
        ) : (
          <>
            <p className={s.seatNo}>Seat <Roll live value={n(seat)} /></p>
            <dl className={s.meta}>
              <div><dt>Layer</dt><dd className="mono"><Roll live value={GLM.dense + Math.floor(seat / GLM.experts)} /></dd></div>
              <div><dt>Expert</dt><dd className="mono"><Roll live value={seat % GLM.experts} /></dd></div>
              <div><dt>Packed size</dt><dd className="mono">20.09 MB</dd></div>
              <div><dt>Match with the original</dt><dd className="mono">{mine?.is ? mine.is.agreement.toFixed(4) : '…'}</dd></div>
              <div><dt>Called for</dt><dd>{called.length ? called.map(([w, i], k) => <span key={w}>{k ? ', ' : ''}<span style={{ color: wordHue(i) }}>{w}</span></span>) : 'nothing in this sentence'}</dd></div>
              <div><dt>Holder</dt><dd>opens when GLM-5.2 is listed</dd></div>
            </dl>
            <p className={s.label}>Fingerprint of its weights</p>
            <p className={s.print}>{mine ? mine.is?.fingerprint ?? 'Could not load it. Point at the seat again.' : ' '}</p>
            <p className={`${s.label} ${s.make}`}>Make it on your own computer</p>
            <p className={s.command}>quorum expert {seat}</p>
            <p className={s.quiet}>Match is cosine similarity on 64 random inputs, where 1 is identical. Anyone who packs this expert gets the same fingerprint.</p>
            <div className={s.acts}><button type="button" className="btn btn-ghost" onClick={() => { clear(); setPlay((k) => k + 1); }}>Back to the sentence</button></div>
          </>
        )}
      </aside>
    </div>
  );
}

const geo = (w: number, h: number): Orbit => {
  const r1 = Math.min(w, h) * 0.47;
  return { cx: w / 2, cy: h / 2, r0: r1 * 0.42, r1, rings: TOY.rings, perRing: TOY.per };
};
const holdersOf = (seat: number) => R.nodes.filter((h) => h.seats.includes(seat));

function Rehearsal({ seat, choose }: Side) {
  const cv = useRef<HTMLCanvasElement>(null);
  const maxHeat = useMemo(() => Math.max(...R.heat), []);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const g = geo(rect.width, rect.height), dot = Math.max(4, Math.min(8, g.r1 / 40));
    ctx.strokeStyle = 'rgba(232, 238, 246, 0.06)';
    for (let ring = 0; ring < TOY.rings; ring++) {
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, g.r0 + ((g.r1 - g.r0) * ring) / (TOY.rings - 1), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let ring = 0; ring < TOY.rings; ring++) {
      for (let i = 0; i < TOY.per; i++) {
        const id = ring * TOY.per + i;
        const [x, y] = orbitXY(g, ring, i);
        ctx.fillStyle = id === seat ? '#ffffff' : R.front.includes(id) ? '#f2b45a' : spectrumRgba(i / TOY.per, 0.2 + (R.heat[id] / maxHeat) * 0.8);
        ctx.beginPath();
        ctx.arc(x, y, id === seat ? dot * 1.6 : dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (seat !== null) {
      const [x, y] = orbitXY(g, Math.floor(seat / TOY.per), seat % TOY.per);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.beginPath();
      ctx.moveTo(g.cx, g.cy);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }, [seat, maxHeat]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [draw]);

  const pick = (hold: boolean) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(), id = orbitHit(geo(rect.width, rect.height), e.clientX - rect.left, e.clientY - rect.top);
    if (id !== null) choose(id, hold);
  };
  const holders = seat === null ? [] : holdersOf(seat), total = holders.reduce((a, h) => a + Number(BigInt(h.holdings) / 1_000_000n), 0);

  return (
    <div className={s.grid}>
      <canvas ref={cv} className={s.canvas} onPointerMove={pick(false)} onPointerDown={pick(true)} role="img" aria-label="The 80-seat rehearsal chamber, colored by how often each seat was called." />
      <aside className={s.panel} aria-live="polite">
        {seat === null ? (
          <>
            <h3>The rehearsal chamber.</h3>
            <p>Six holders on a local validator. Brighter seats were called more often across the three rehearsal prompts; amber seats are the front bench. Point at one to see who held it.</p>
          </>
        ) : (
          <>
            <p className={s.seatNo}>Seat <Roll live value={n(seat)} /></p>
            <dl className={s.meta}>
              <div><dt>Layer</dt><dd className="mono"><Roll live value={TOY.dense + Math.floor(seat / TOY.per)} /></dd></div>
              <div><dt>Expert</dt><dd className="mono"><Roll live value={seat % TOY.per} /></dd></div>
              <div><dt>Calls in the rehearsal</dt><dd className="mono">{R.heat[seat]}</dd></div>
              <div><dt>Bench</dt><dd>{R.front.includes(seat) ? 'front' : 'back'}</dd></div>
            </dl>
            <table className={`table ${s.holders}`}>
              <thead><tr><th>Held by</th><th className="r">Share by holdings</th></tr></thead>
              <tbody>
                {holders.map((h) => <tr key={h.label}><td>{h.label}{h.dropped ? ' (dropped)' : ''}</td><td className="r mono">{Math.round((Number(BigInt(h.holdings) / 1_000_000n) / total) * 100)}%</td></tr>)}
              </tbody>
            </table>
          </>
        )}
      </aside>
    </div>
  );
}
