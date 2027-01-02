'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { hear } from '@/lib/floor';
import { spectrumRgba } from '@/lib/spectrum';
import { drawFlash, flashSays, type FlashShot } from '@/lib/flash-picture';
import { withWork, workOut, type Worked } from '@/lib/pencil';
import { Picture } from './Picture';
import { WorkedOut } from './WorkedOut';
import s from '@/app/glm-4-7-flash/glm.module.css';

/** GLM-4.7-Flash as our one server answers it: 46 layers that carry experts, 64 in each, 4 called for every word in every layer. */
export const FLASH = { layers: 46, per: 64, asked: 4, seats: 2944 } as const;
const API = (process.env.NEXT_PUBLIC_GLM_URL ?? '/glm/v1').replace(/\/$/, '');
const ASKS = ['Why is the sky blue? Keep it short.', 'Write a haiku about the first day of a year.', 'What does a compiler do, in two sentences?'];

/** The model marks a few words **like this**; they are shown in a heavier weight instead. */
const strong = (t: string) => t.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));

type Call = { layer: number; seats: number[] };
type Word = { i: number; text: string; stop: boolean; ms: number; calls?: Call[] };
type Done = { words: number; ms: number; firstMs: number };
type At = 'idle' | 'waiting' | 'reading' | 'writing' | 'done' | 'failed';

const n = (v: number) => v.toLocaleString('en-US');

/** Seat number to its place on the board: one row per layer, the experts of that layer across. */
const place = (seat: number) => ({ row: Math.floor(seat / FLASH.per), col: seat % FLASH.per });

export function AskFlash() {
  const [q, setQ] = useState(''), [at, setAt] = useState<At>('idle'), [text, setText] = useState(''), [why, setWhy] = useState('');
  const [words, setWords] = useState(0), [calls, setCalls] = useState(0), [lit, setLit] = useState(0), [first, setFirst] = useState<number | null>(null), [rate, setRate] = useState<number | null>(null), [line, setLine] = useState<number | null>(null);
  const board = useRef<HTMLCanvasElement>(null), heat = useRef(new Float32Array(FLASH.seats)), ever = useRef(new Set<number>()), stop = useRef<AbortController | null>(null), began = useRef(0), firstAt = useRef(0), hits = useRef(new Uint16Array(FLASH.seats));
  const [shot, setShot] = useState<FlashShot | null>(null), [work, setWork] = useState<Worked | null>(null);
  const drawShot = useCallback((c: HTMLCanvasElement, face: string, mono: string) => { if (shot) drawFlash(c, shot, face, mono); }, [shot]);

  const draw = useCallback(() => {
    const c = board.current;
    if (!c) return;
    const w = c.clientWidth, cell = w / FLASH.per, h = cell * FLASH.layers * 0.62, dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = `${h}px`; }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const rh = h / FLASH.layers;
    for (let seat = 0; seat < FLASH.seats; seat++) {
      const { row, col } = place(seat), v = heat.current[seat], x = col * cell, y = row * rh;
      if (v > 0.02) { g.fillStyle = spectrumRgba(col / (FLASH.per - 1), Math.min(1, 0.35 + v)); g.fillRect(x + 0.5, y + 0.5, cell - 1, rh - 1); }
      else { g.fillStyle = ever.current.has(seat) ? 'rgba(206, 224, 255, 0.16)' : 'rgba(206, 224, 255, 0.06)'; g.fillRect(x + 1, y + 1, cell - 2, rh - 2); }
    }
  }, []);

  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      const fade = Math.exp(-(t - last) / 900);
      last = t;
      for (let i = 0; i < FLASH.seats; i++) heat.current[i] *= fade;
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const again = () => { const c = board.current; if (c) c.width = 0; };
    addEventListener('resize', again);
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', again); stop.current?.abort(); };
  }, [draw]);

  const ask = async (question: string) => {
    const typed = question.trim();
    if (!typed || at === 'waiting' || at === 'reading' || at === 'writing') return;
    stop.current?.abort();
    const ctl = new AbortController();
    stop.current = ctl;
    heat.current.fill(0); ever.current.clear(); hits.current.fill(0); setShot(null);
    setText(''); setWhy(''); setWords(0); setCalls(0); setLit(0); setFirst(null); setRate(null); setLine(null); setAt('waiting');
    began.current = performance.now(); firstAt.current = 0;
    // A question any computer answers exactly (a prime, a sum, a count) is worked out here first and handed over with it, as on the live chamber.
    const worked = workOut(typed);
    setWork(worked);
    let said = '', count = 0, called = 0;
    try {
      const res = await fetch(`${API}/chat`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: withWork(typed, worked) }], ...(worked && { temperature: 0 }) }), signal: ctl.signal });
      if (!res.ok || !res.body) {
        let msg = res.status === 429 ? 'Lots of people are asking right now. Try again in a minute.' : 'The server didn’t answer just now. Try again in a minute.';
        try { const { error } = (await res.json()) as { error?: string | { message?: string } }; const m = typeof error === 'string' ? error : error?.message; if (m && res.status === 429) msg = `${m[0].toUpperCase()}${m.slice(1)}.`; } catch {}
        throw new Error(msg);
      }
      await hear(res.body, {
        queue: (d: { position: number }) => setLine(d.position),
        start: () => { setLine(null); setAt('reading'); },
        word: (d: Word) => {
          if (!firstAt.current) { firstAt.current = performance.now(); setFirst((firstAt.current - began.current) / 1000); }
          setAt('writing');
          for (const c of d.calls ?? []) for (const seat of c.seats) { if (seat < 0 || seat >= FLASH.seats) continue; heat.current[seat] = 1; ever.current.add(seat); hits.current[seat]++; called++; }
          if (!d.stop) { said += d.text; count++; }
          setText(said); setWords(count); setCalls(called); setLit(ever.current.size);
          const after = (performance.now() - firstAt.current) / 1000;
          if (count > 3 && after > 0.5) setRate((count - 1) / after);
        },
        back: (d: { text: string }) => { if (d.text) setText(d.text); },
        done: (d: Done) => {
          setAt('done');
          const r = d.words > 1 && d.ms > d.firstMs ? (d.words - 1) / ((d.ms - d.firstMs) / 1000) : null;
          if (r !== null) setRate(r);
          setShot({ question: typed, hits: Uint16Array.from(hits.current), words: count, calls: called, rate: r });
        },
        error: (d: { message?: string }) => { throw new Error(d.message ? `${d.message[0].toUpperCase()}${d.message.slice(1)}.` : 'It stopped partway. Ask again.'); },
      });
      setAt((v) => (v === 'failed' ? v : 'done'));
    } catch (e) {
      if (ctl.signal.aborted) return;
      setWhy((e as Error).message || 'It stopped partway. Ask again.');
      setAt('failed');
    }
  };

  const submit = (e: FormEvent) => { e.preventDefault(); void ask(q); };
  const busy = at === 'waiting' || at === 'reading' || at === 'writing';
  const status = line !== null ? `${n(line)} ${line === 1 ? 'question is' : 'questions are'} ahead of yours` : at === 'waiting' ? 'Sending your question' : at === 'reading' ? 'Reading your question' : at === 'writing' ? 'Writing' : at === 'done' ? 'Done' : '';

  return (
    <section className={s.ask} aria-label="Ask GLM-4.7-Flash">
      <form className={s.form} onSubmit={submit}>
        <textarea value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(q); } }} placeholder="Ask it anything" aria-label="Your question" maxLength={2000} rows={2} />
        <button type="submit" className="btn btn-primary" disabled={busy || !q.trim()}>{busy ? 'Answering' : 'Ask'}</button>
      </form>
      <ul className={s.tries}>{ASKS.map((x) => <li key={x}><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setQ(x); void ask(x); }}>{x}</button></li>)}</ul>
      <div className={s.out}>
        <div className={s.answer} aria-live="polite">
          <p className={s.state} role="status">{why || status || 'Its answer appears here, word by word'}</p>
          {work && at !== 'idle' && <WorkedOut work={work} />}
          {text && <p className={s.text}>{strong(text)}</p>}
        </div>
        <figure className={s.board}>
          <canvas ref={board} role="img" aria-label={`GLM-4.7-Flash’s ${n(FLASH.seats)} seats, one row for each of its ${FLASH.layers} expert layers. ${n(lit)} of them have been called for this answer.`} />
          <figcaption><span>{FLASH.layers} layers down, {FLASH.per} experts across</span><span>{FLASH.asked} called in every layer for each word</span></figcaption>
        </figure>
      </div>
      <dl className={s.facts}>
        <div><dt>{rate === null ? '–' : rate.toFixed(1)}</dt><dd>words a second after the first</dd></div>
        <div><dt>{first === null ? '–' : `${first.toFixed(1)} s`}</dt><dd>from pressing Ask to the first word</dd></div>
        <div><dt>{n(calls)}</dt><dd>seat calls to read your question and write {words === 1 ? 'one word' : `${n(words)} words`}</dd></div>
        <div><dt>{n(lit)}</dt><dd>different seats of {n(FLASH.seats)} did the work</dd></div>
      </dl>
      {shot && at === 'done' && (
        <Picture className={`panel ${s.picture}`} draw={drawShot} name="glm-4.7-flash-board.png" text={flashSays(shot)} url="https://quorumchamber.com/glm-4-7-flash/" title="Keep your board" label={`Your question, and the ${FLASH.seats.toLocaleString('en-US')} seats of GLM-4.7-Flash with the ones that answered it lit`} note="The picture is made on this page. Nothing leaves it until you post it.">
          Your question and every seat that answered it, as one picture. Post it and see whose question wakes the most of the model.
        </Picture>
      )}
      <p className={s.note}>Every seat is worked out on our one server for now: 4 CPU cores, no graphics card. The seats are open to claim on Solana, and a claimed seat doesn’t answer here yet. <Link className="link" href="/seat/">How a seat is held</Link></p>
    </section>
  );
}
