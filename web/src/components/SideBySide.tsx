'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FLOOR, hear } from '@/lib/floor';
import { spectrumRgba } from '@/lib/spectrum';
import { withWork, workOut, type Worked } from '@/lib/pencil';
import { WorkedOut } from './WorkedOut';
import s from '@/app/side-by-side/vs.module.css';

const GLM = (process.env.NEXT_PUBLIC_GLM_URL ?? '/glm/v1').replace(/\/$/, '');
const ASKS = ['Is 1,000,003 a prime number?', 'Explain a black hole to a ten-year-old in two sentences.', 'Write a haiku about a laptop left on overnight.'];

/** The two open models this site answers with, each with its own server and its own board of seats. */
const LANES = [
  { key: 'olmoe', name: 'OLMoE 7B', layers: 16, per: 64, asked: 8, url: `${FLOOR}/v1/chat`, page: '/live/' },
  { key: 'glm', name: 'GLM-4.7-Flash', layers: 46, per: 64, asked: 4, url: `${GLM}/chat`, page: '/glm-4-7-flash/' },
] as const;
type Lane = (typeof LANES)[number];
type At = 'idle' | 'waiting' | 'writing' | 'done' | 'failed';
type Seen = { at: At; text: string; words: number; calls: number; lit: number; first: number | null; rate: number | null; why: string };
const FRESH: Seen = { at: 'idle', text: '', words: 0, calls: 0, lit: 0, first: null, rate: null, why: '' };

const n = (v: number) => v.toLocaleString('en-US');
const strong = (t: string) => t.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));

/** The seats one streamed word called, as board positions: OLMoE sends the experts of each layer, GLM-4.7-Flash sends seat numbers per layer. */
function seatsOf(lane: Lane, d: { e?: number[][]; calls?: { seats: number[] }[] }): number[] {
  if (lane.key === 'olmoe') return (d.e ?? []).flatMap((l, layer) => l.map((e) => layer * lane.per + e));
  return (d.calls ?? []).flatMap((c) => c.seats);
}

function Board({ lane, heat, ever }: { lane: Lane; heat: Float32Array; ever: Set<number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const cw = w / lane.per, rh = h / lane.layers, seats = lane.layers * lane.per;
    for (let seat = 0; seat < seats; seat++) {
      const row = Math.floor(seat / lane.per), col = seat % lane.per, v = heat[seat], x = col * cw, y = row * rh;
      if (v > 0.02) { g.fillStyle = spectrumRgba(col / (lane.per - 1), Math.min(1, 0.35 + v)); g.fillRect(x + 0.5, y + 0.5, cw - 1, rh - 1); }
      else { g.fillStyle = ever.has(seat) ? 'rgba(206, 224, 255, 0.16)' : 'rgba(206, 224, 255, 0.06)'; g.fillRect(x + 1, y + 1, cw - 2, rh - 2); }
    }
  }, [lane, heat, ever]);

  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      const fade = Math.exp(-(t - last) / 900);
      last = t;
      for (let i = 0; i < heat.length; i++) heat[i] *= fade;
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const again = () => { const c = ref.current; if (c) c.width = 0; };
    addEventListener('resize', again);
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', again); };
  }, [draw, heat]);

  const seats = lane.layers * lane.per;
  return (
    <figure className={s.board}>
      <canvas ref={ref} role="img" aria-label={`${lane.name}’s ${n(seats)} seats, one row for each of its ${lane.layers} expert layers`} style={{ aspectRatio: `${lane.per} / ${Math.round(lane.layers * 0.62)}` }} />
      <figcaption><span>{lane.layers} layers, {lane.per} experts each</span><span>{lane.asked} called per layer for every word</span></figcaption>
    </figure>
  );
}

export function SideBySide() {
  const [q, setQ] = useState(''), [work, setWork] = useState<Worked | null>(null), [asked, setAsked] = useState('');
  const [seen, setSeen] = useState<Record<Lane['key'], Seen>>({ olmoe: FRESH, glm: FRESH });
  const heats = useRef(Object.fromEntries(LANES.map((l) => [l.key, new Float32Array(l.layers * l.per)])) as Record<Lane['key'], Float32Array>);
  const evers = useRef(Object.fromEntries(LANES.map((l) => [l.key, new Set<number>()])) as Record<Lane['key'], Set<number>>);
  const stops = useRef<AbortController[]>([]);

  useEffect(() => () => stops.current.forEach((c) => c.abort()), []);

  const set = (key: Lane['key'], v: Partial<Seen>) => setSeen((all) => ({ ...all, [key]: { ...all[key], ...v } }));

  const run = async (lane: Lane, content: string, exact: boolean, ctl: AbortController) => {
    const heat = heats.current[lane.key], ever = evers.current[lane.key], began = performance.now();
    heat.fill(0); ever.clear();
    set(lane.key, { ...FRESH, at: 'waiting' });
    let said = '', words = 0, calls = 0, firstAt = 0;
    const body = lane.key === 'olmoe' ? { messages: [{ role: 'user', content }], maxTokens: 160, ...(exact && { temperature: 0 }) } : { messages: [{ role: 'user', content }], ...(exact && { temperature: 0 }) };
    try {
      const res = await fetch(lane.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(res.status === 429 ? 'Lots of people are asking right now. Try again in a minute.' : 'The server didn’t answer just now. Try again in a minute.');
      const word = (d: { text: string; stop?: boolean; e?: number[][]; calls?: { seats: number[] }[] }) => {
        if (!firstAt) { firstAt = performance.now(); set(lane.key, { first: (firstAt - began) / 1000 }); }
        for (const seat of seatsOf(lane, d)) { if (seat < 0 || seat >= heat.length) continue; heat[seat] = 1; ever.add(seat); calls++; }
        if (!d.stop) { said += d.text; words++; }
        const after = (performance.now() - firstAt) / 1000;
        set(lane.key, { at: 'writing', text: said, words, calls, lit: ever.size, ...(words > 3 && after > 0.5 && { rate: (words - 1) / after }) });
      };
      await hear(res.body, {
        token: word,
        word,
        back: (d: { text: string }) => { if (d.text) set(lane.key, { text: d.text }); },
        error: (d: { message?: string }) => { throw new Error(d.message ? `${d.message[0].toUpperCase()}${d.message.slice(1)}.` : 'It stopped partway. Ask again.'); },
      });
      set(lane.key, { at: 'done' });
    } catch (e) {
      if (ctl.signal.aborted) return;
      set(lane.key, { at: 'failed', why: (e as Error).message || 'It stopped partway. Ask again.' });
    }
  };

  const busy = LANES.some((l) => seen[l.key].at === 'waiting' || seen[l.key].at === 'writing');

  const ask = (question: string) => {
    const typed = question.trim();
    if (!typed || busy) return;
    stops.current.forEach((c) => c.abort());
    const worked = workOut(typed);
    setWork(worked); setAsked(typed);
    stops.current = LANES.map((lane) => {
      const ctl = new AbortController();
      void run(lane, withWork(typed, worked), !!worked, ctl);
      return ctl;
    });
  };

  const submit = (e: FormEvent) => { e.preventDefault(); ask(q); };
  const state = (v: Seen) => v.why || (v.at === 'waiting' ? 'Sending your question' : v.at === 'writing' ? 'Writing' : v.at === 'done' ? `Done, ${n(v.words)} words` : 'Its answer appears here');

  return (
    <section className={s.vs} aria-label="Ask two open models at once">
      <form className={s.form} onSubmit={submit}>
        <textarea value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(q); } }} placeholder="Ask both of them anything" aria-label="Your question" maxLength={2000} rows={2} />
        <button type="submit" className="btn btn-primary" disabled={busy || !q.trim()}>{busy ? 'Answering' : 'Ask both'}</button>
      </form>
      <ul className={s.tries}>{ASKS.map((x) => <li key={x}><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setQ(x); ask(x); }}>{x}</button></li>)}</ul>
      {work && asked && <div className={s.work}><WorkedOut work={work} /></div>}
      <div className={s.lanes}>
        {LANES.map((lane) => {
          const v = seen[lane.key];
          return (
            <article key={lane.key} className={s.lane} aria-label={lane.name}>
              <header className={s.name}><h2>{lane.name}</h2><Link className="link" href={lane.page}>Its own page</Link></header>
              <div className={s.answer} aria-live="polite">
                <p className={s.state} role="status">{state(v)}</p>
                {v.text && <p className={s.text}>{strong(v.text)}</p>}
              </div>
              <Board lane={lane} heat={heats.current[lane.key]} ever={evers.current[lane.key]} />
              <dl className={s.facts}>
                <div><dt>{v.first === null ? '–' : `${v.first.toFixed(1)} s`}</dt><dd>to the first word</dd></div>
                <div><dt>{v.rate === null ? '–' : v.rate.toFixed(1)}</dt><dd>words a second</dd></div>
                <div><dt>{n(v.lit)}</dt><dd>of {n(lane.layers * lane.per)} seats called</dd></div>
              </dl>
            </article>
          );
        })}
      </div>
      <p className={s.note}>Both answer from servers of ours for now, no graphics card in either. Their seats are listed on Solana, and GLM-5.2, the big open model these two lead up to, is cut the same way into 19,200 seats that holders claim ahead of its floor.</p>
    </section>
  );
}
