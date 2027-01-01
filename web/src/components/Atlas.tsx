'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { callsByWord, run, seatFacts, wholeWords, wordsOf, type SeatFacts } from '@/lib/glmSeats';
import { drawPicked } from '@/lib/picture';
import { R } from '@/lib/rehearsal';
import { onSeen, reducedMotion } from '@/lib/seen';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { onSolana } from '@/lib/wordtrace';
import s from './Atlas.module.css';
import { AtlasLive } from './AtlasLive';
import { AtlasNext } from './AtlasNext';
import { AtlasRing } from './AtlasRing';
import { GlmMap, wordHue } from './GlmMap';
import { Picture } from './Picture';
import { Roll } from './Roll';
import { SeatFace } from './SeatFace';

type Mode = 'glm' | 'next' | 'live' | 'toy';
const HASH: Partial<Record<Mode, string>> = { next: '#glm-5.4', live: '#live' };
const TOY = { rings: R.model.layers - R.model.dense, per: R.model.experts, dense: R.model.dense, seats: R.model.seats };
const SEATS: Record<Mode, number> = { glm: GLM.seats, next: GLM.seats, live: 1024, toy: TOY.seats };
const n = (v: number) => v.toLocaleString('en-US');

export function Atlas() {
  const [mode, setMode] = useState<Mode>('glm');
  const [seat, setSeat] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const held = useRef<number | null>(null), [kept, setKept] = useState<number | null>(null), all = useRef<HTMLDivElement>(null);

  const choose = useCallback((id: number, hold: boolean) => {
    if (!hold && held.current !== null) return;
    if (hold) {
      held.current = held.current === id ? null : id;
      setKept(held.current);
      if (mode === 'glm') history.replaceState(null, '', held.current === null ? location.pathname + location.search : `#${id}`);
    }
    setSeat(id);
  }, [mode]);
  const clear = useCallback(() => { setSeat(null); held.current = null; setKept(null); }, []);
  const show = (m: Mode) => { setMode(m); clear(); history.replaceState(null, '', HASH[m] ?? location.pathname); };
  useEffect(() => {
    const read = () => { const m = (['next', 'live'] as const).find((k) => HASH[k] === location.hash.split('/')[0]); if (m) { setMode(m); clear(); }
      // Somebody's seat, sent along as a link.
      const sent = /^#(\d{1,5})$/.exec(location.hash), id = sent ? Number(sent[1]) : NaN;
      if (id < GLM.seats) { setMode('glm'); held.current = id; setKept(id); setSeat(id); requestAnimationFrame(() => (matchMedia('(max-width: 960px)').matches ? all.current?.querySelector('aside') : all.current)?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })); }
    };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, [clear]);
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(query.replace(/[^0-9]/g, ''));
    if (query.trim() !== '' && id < SEATS[mode]) { held.current = null; choose(id, true); }
  };

  return (
    <div className={s.atlas} ref={all}>
      <div className={s.bar}>
        <div className={s.modes} role="tablist" aria-label="Chamber">
          <button role="tab" aria-selected={mode === 'glm'} className={mode === 'glm' ? s.on : ''} onClick={() => show('glm')}>GLM-5.2<span className={s.extra}> · 19,200 seats</span></button>
          <button role="tab" aria-selected={mode === 'next'} className={mode === 'next' ? s.on : ''} onClick={() => show('next')}>GLM-5.4<span className={s.extra}> · same seats</span></button>
          <button role="tab" aria-selected={mode === 'live'} className={mode === 'live' ? s.on : ''} onClick={() => show('live')}>Live chamber<span className={s.extra}> · 1,024 seats</span></button>
          <button role="tab" aria-selected={mode === 'toy'} className={mode === 'toy' ? s.on : ''} onClick={() => show('toy')}>Rehearsal<span className={s.extra}> · 80 seats</span></button>
        </div>
        <form onSubmit={go} className={s.find}>
          <label htmlFor="seat-q" className="sr-only">Find a seat</label>
          <input id="seat-q" inputMode="numeric" placeholder={`Seat 0–${n(SEATS[mode] - 1)}`} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn btn-ghost" type="submit">Find</button>
        </form>
      </div>
      {mode === 'glm' ? <Glm seat={seat} kept={kept} choose={choose} clear={() => { clear(); history.replaceState(null, '', location.pathname + location.search); }} /> : mode === 'next' ? <AtlasNext seat={seat} choose={choose} clear={clear} /> : mode === 'live' ? <AtlasLive seat={seat} choose={choose} clear={clear} /> : <Rehearsal seat={seat} choose={choose} />}
    </div>
  );
}

export type Side = { seat: number | null; choose: (id: number, hold: boolean) => void };

const ones = (v: number) => { let k = 0; for (; v; v &= v - 1) k++; return k; };

const layerOf = (seat: number) => GLM.dense + Math.floor(seat / GLM.experts), expertOf = (seat: number) => seat % GLM.experts;

function Glm({ seat, kept, choose, clear }: Side & { kept: number | null; clear: () => void }) {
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

  // Asked for once, every seat after it is looked up on Solana by itself.
  const [asked, setAsked] = useState(false), [chain, setChain] = useState<{ seat: number; is: Awaited<ReturnType<typeof onSolana>> | null } | null>(null), print = facts?.seat === seat ? facts.is?.fingerprint ?? null : null;
  useEffect(() => {
    if (!asked || seat === null || !print) return;
    let gone = false;
    onSolana(seat, print).then((is) => { if (!gone) setChain({ seat, is }); }, () => { if (!gone) { setChain({ seat, is: null }); setAsked(false); } });
    return () => { gone = true; };
  }, [asked, seat, print]);
  const there = chain?.seat === seat ? chain : null, checked = !!there?.is?.same;
  const picked = kept !== null && kept === seat ? print : null;
  const draw = useCallback((c: HTMLCanvasElement, face: string, mono: string) => { if (kept !== null && picked) drawPicked(c, { seat: kept, layer: layerOf(kept), expert: expertOf(kept), print: picked, checked }, face, mono); }, [kept, picked, checked]);
  const any = () => { step('seatpick'); choose(Math.floor(Math.random() * GLM.seats), true); };

  const mine = facts?.seat === seat ? facts : null, bits = seat === null ? 0 : words[seat];
  const called = [...new Map(wholeWords.flatMap((w, i) => (bits & (1 << i) ? [[w, i] as const] : []))).entries()];
  return (
    <>
    <div className={s.grid} ref={box}>
      <GlmMap seat={seat} onSeat={choose} play={play} />
      <aside className={s.panel} aria-live="polite">
        {seat === null ? (
          <>
            <h3>One sentence, {n(answered)} seats</h3>
            <p>GLM-5.2 read the line below. For each piece of it, all 75 layers called 8 experts, and a packed seat answered every call. Those are the lit dots, from the first layer in the middle to the last at the edge.</p>
            <p className={s.said}>{run.words.map((w, i) => <span key={i} style={{ color: wordHue(i) }}>{w}</span>)} <b>{run.seats.word.trim()}</b></p>
            <div className={s.acts}>
              <button type="button" className="btn btn-primary" onClick={any}>Give me a seat</button>
              <button type="button" className="btn btn-ghost" onClick={() => setPlay((k) => k + 1)}>Play it again</button>
              <button type="button" className="btn btn-ghost" onClick={() => choose(busiest, true)}>Busiest seat</button>
            </div>
            <p className={s.quiet}>Point at a dot to see its seat. Click to keep it. The two marker tokens in front of the sentence called {n(run.distinct - answered)} seats more.</p>
          </>
        ) : (
          <>
            <SeatFace className={s.face} print={print} label={`The 256 bits of seat ${n(seat)}’s fingerprint, as lit places in a half circle.`} />
            <p className={s.seatNo}>Seat <Roll live value={n(seat)} /></p>
            <dl className={s.meta}>
              <div><dt>Layer</dt><dd className="mono"><Roll live value={layerOf(seat)} /></dd></div>
              <div><dt>Expert</dt><dd className="mono"><Roll live value={expertOf(seat)} /></dd></div>
              <div><dt>Packed size</dt><dd className="mono">20.09 MB</dd></div>
              <div><dt>Match with the original</dt><dd className="mono">{mine?.is ? mine.is.agreement.toFixed(4) : '…'}</dd></div>
              <div><dt>Called for</dt><dd>{called.length ? called.map(([w, i], k) => <span key={w}>{k ? ', ' : ''}<span style={{ color: wordHue(i) }}>{w}</span></span>) : 'nothing in this sentence'}</dd></div>
              <div><dt>Holder</dt><dd>nobody yet, open to claim</dd></div>
              <div><dt>On Solana</dt><dd aria-live="polite">{there?.is ? there.is.same ? <b className={s.same}>matches {there.is.root.slice(0, 8)}</b> : 'does not match' : asked ? 'checking' : <button type="button" className={s.check} disabled={!print} onClick={() => { step('seatcheck'); setAsked(true); }}>{there ? 'No answer. Try again' : 'Check it now'}</button>}</dd></div>
            </dl>
            <p className={s.label}>Fingerprint of its weights</p>
            <p className={s.print}>{mine ? mine.is?.fingerprint ?? 'Could not load it. Point at the seat again.' : ' '}</p>
            <p className={`${s.label} ${s.make}`}>Make it yourself, <Link className="link" href={`/seat/?expert=${seat}#real`}>in this browser</Link> or with</p>
            <p className={s.command}>npx quorumchamber expert {seat}</p>
            <p className={s.quiet}>The picture on top is the fingerprint, a place for each of its 256 bits. Match is cosine similarity on 64 random inputs, where 1 is identical.</p>
            <div className={s.acts}>
              <button type="button" className="btn btn-primary" onClick={any}>Another seat</button>
              <button type="button" className="btn btn-ghost" onClick={() => { clear(); setPlay((k) => k + 1); }}>Back to the sentence</button>
            </div>
          </>
        )}
      </aside>
    </div>
    {kept !== null && picked && (
      <Picture className={s.picture} draw={draw} name={`glm-5.2-seat-${kept}.png`} url={`https://quorumchamber.com/atlas/#${kept}`} title={`Is ${n(kept)} your seat?`} label={`Seat ${n(kept)} of GLM-5.2: layer ${layerOf(kept)}, expert ${expertOf(kept)}, and its fingerprint drawn as a half circle.`}
        text={`My pick is seat ${n(kept)} of GLM-5.2: layer ${layerOf(kept)}, expert ${expertOf(kept)}. One of 19,200.\n\nWhich one would you take? @quorumchamber`} note="A pick here reserves nothing. A seat is held by claiming it on Solana.">
        Each of the 19,200 looks different, because each one is a different piece of the AI. Show them this one, and the link opens it on the map.
      </Picture>
    )}
    </>
  );
}

const holdersOf = (seat: number) => R.nodes.filter((h) => h.seats.includes(seat));

function Rehearsal({ seat, choose }: Side) {
  const maxHeat = useMemo(() => Math.max(...R.heat), []);
  const dot = useCallback((id: number, room: number) => ({ r: Math.max(4, Math.min(8, room)), color: R.front.includes(id) ? '#f2b45a' : spectrumRgba((id % TOY.per) / TOY.per, 0.2 + (R.heat[id] / maxHeat) * 0.8) }), [maxHeat]);
  const holders = seat === null ? [] : holdersOf(seat), total = holders.reduce((a, h) => a + Number(BigInt(h.holdings) / 1_000_000n), 0);

  return (
    <div className={s.grid}>
      <AtlasRing rings={TOY.rings} per={TOY.per} seat={seat} choose={choose} dot={dot} label="The 80-seat rehearsal chamber, colored by how often each seat was called." />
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
