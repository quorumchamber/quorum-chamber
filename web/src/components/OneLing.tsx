'use client';

import { useEffect, useRef, useState } from 'react';
import { GATE, PLACE, UP } from '@/data/portrait-ling';
import { FIRST, HIDDEN, INTER, LAYERS, PER, READ_BYTES } from '@/lib/ling';
import type { News, Pick } from '@/lib/ling.worker';
import { LING, LING_EXPERT_BYTES } from '@/lib/fits';
import { drawPortrait, neurons, type Levels } from '@/lib/real';
import { step } from '@/lib/step';
import s from './RealSeat.module.css';

/** Which dot of the wheel an expert is: its ring and its place on it. */
export type Place = { row: number; expert: number };
type State = { at: 'idle' | 'pack' | 'ask' | 'done' } | { at: 'read'; bytes: number } | { at: 'error'; why: string };
type Ran = Extract<News, { at: 'ran' }> & Place;

const CALLS = LING.rows * LING.topK, WIDE = 1280, TALL = 750, ORDER = ['read', 'pack', 'ask', 'done'] as const, BASE = process.env.NEXT_PUBLIC_LING_FILES;
const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`, secs = (ms: number) => (ms < 100 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`), took = (ms: number) => `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
const level = (b: string) => Array.from(atob(b), (c) => c.charCodeAt(0) / 255), EMPTY: Levels = { gate: new Float64Array(INTER), up: new Float64Array(INTER) };
const any = (not: Place[]): Place => { for (;;) { const row = Math.floor(Math.random() * LAYERS), expert = Math.floor(Math.random() * PER); if (!not.some((p) => p.row === row && p.expert === expert)) return { row, expert }; } };
const named = ({ row, expert }: Place) => `layer ${FIRST + row}, expert ${expert}`;

/** The portrait with its name under it, as a picture to keep. */
function card(ran: Ran): Promise<Blob | null> {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, face = getComputedStyle(document.body).fontFamily;
  c.width = 1600; c.height = 900;
  g.fillStyle = '#05070d'; g.fillRect(0, 0, 1600, 900);
  drawPortrait(g, neurons(ran.blob, HIDDEN, INTER), 800, 700, 1240);
  g.fillStyle = '#edf1f7'; g.textBaseline = 'alphabetic'; g.font = `500 54px ${face}`; g.fillText(`${LING.name}, ${named(ran)}`, 60, 790);
  g.fillStyle = '#a7b1c0'; g.font = `400 28px ${face}`; g.fillText(`One of its ${LING.seats.toLocaleString('en-US')} experts. In a browser tab it took ${took(ran.ms)} to answer.`, 60, 840);
  g.textAlign = 'right'; g.fillStyle = '#edf1f7'; g.font = `500 34px ${face}`; g.fillText('Quorum', 1540, 840);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}

/** One real expert of Ling-3.3-flash, read, packed and asked in this tab. `ran`: the ones this tab has had so far. */
export function OneLing({ ran, onRan }: { ran: Place[]; onRan: (p: Place) => void }) {
  const [st, setSt] = useState<State>({ at: 'idle' }), [last, setLast] = useState<Ran | null>(null), worker = useRef<Worker | null>(null), canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const busy = st.at === 'read' || st.at === 'pack' || st.at === 'ask';
  useEffect(() => { if (window.location.hash === '#one') box.current?.scrollIntoView(); return () => worker.current?.terminate(); }, []);
  // One we ran earlier, then empty chairs while yours is on its way, then yours.
  useEffect(() => {
    const g = canvas.current!.getContext('2d')!;
    g.clearRect(0, 0, WIDE, TALL);
    drawPortrait(g, last ? neurons(last.blob, HIDDEN, INTER) : busy ? EMPTY : { gate: level(GATE), up: level(UP) }, WIDE / 2, TALL - 72, WIDE - 128);
  }, [last, busy]);

  const run = () => {
    const at = any(ran), w = new Worker(new URL('../lib/ling.worker.ts', import.meta.url), { type: 'module' });
    worker.current?.terminate();
    worker.current = w;
    setLast(null); setSt({ at: 'read', bytes: 0 }); step('onerun');
    const fail = (why: string) => { w.terminate(); setSt({ at: 'error', why }); };
    w.onerror = () => fail('This browser stopped the work. It needs about 200 MB of free memory for a moment.');
    w.onmessage = ({ data: h }: MessageEvent<News>) => {
      if (h.at === 'failed') return fail(/could not read|fetch|load/i.test(h.why) ? 'The model’s files could not be read just now. Check the connection and try again.' : 'This browser couldn’t run it. It needs about 200 MB of free memory for a moment.');
      if (h.at !== 'ran') return setSt(h);
      w.terminate();
      setLast({ ...h, ...at }); setSt({ at: 'done' }); onRan(at); step('oneran');
    };
    w.postMessage({ layer: FIRST + at.row, expert: at.expert, copies: window.matchMedia('(pointer: coarse)').matches ? 4 : 12, base: BASE } satisfies Pick);
  };
  const keep = async () => {
    const png = last && await card(last);
    if (!png) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(png); a.download = `ling-3.3-flash-${FIRST + last.row}-${last.expert}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const now = busy || st.at === 'done' ? ORDER.indexOf(st.at as (typeof ORDER)[number]) : -1, mark = (i: number) => (now > i ? 'done' : now === i ? 'now' : 'next'), shown = last ?? PLACE;
  const post = last && `https://x.com/intent/post?text=${encodeURIComponent(`I just ran a real piece of Ling-3.3-flash in a browser tab: ${named(last)}. It took ${took(last.ms)} to answer.\n\nThere are 34,816 of them and every one has its own portrait. Which one did you get? @quorumchamber`)}&url=${encodeURIComponent(`https://quorumchamber.com${LING.path}#one`)}`;

  return (
    <div id="one" ref={box} className={`panel ${s.real}`} aria-busy={busy}>
      <figure className={s.face}>
        <div className={s.frame}>
          <canvas ref={canvas} width={WIDE} height={TALL} data-in={last ? '' : undefined} role="img" aria-label={busy ? 'Empty chairs' : `Portrait of ${named(shown)}`} />
          {busy && <i className={s.load} aria-hidden="true" style={{ transform: `scaleX(${st.at === 'read' ? st.bytes / READ_BYTES : 1})` }} />}
        </div>
        <figcaption>{busy ? 'Its 1,280 neurons take their chairs when it’s here.' : `${LING.name}, ${named(shown)}, with its 1,280 neurons in their chairs. Color is how large a neuron’s gate weights are, and size is its up weights.${last ? ` It’s ${ran.length > 1 ? 'one of the white dots' : 'the white dot'} on the wheel above.` : ' Every expert looks different.'}`}</figcaption>
      </figure>
      <div className={s.side}>
        <h2>Run one of its experts, right here</h2>
        <p>Each of them is a small network that works by itself. This tab reads one from its makers’ files, packs it to 4 bits and asks it something.</p>
        <ol className={s.steps} role="status">
          <li data-at={mark(0)}>Read one of {LING.seats.toLocaleString('en-US')}<span>{st.at === 'read' ? `${(st.bytes / 1e6).toFixed(0)} of ${mb(READ_BYTES)}` : last ? `${mb(READ_BYTES)} in ${secs(last.readMs)}` : mb(READ_BYTES)}</span></li>
          <li data-at={mark(1)}>Pack it to four bits<span>{last ? `${mb(LING_EXPERT_BYTES)} in ${secs(last.packMs)}` : mb(LING_EXPERT_BYTES)}</span></li>
          <li data-at={mark(2)}>Ask it, on one core<span>{last ? `${took(last.ms)} an answer` : 'time for an answer'}</span></li>
          <li data-at={mark(2) === 'done' ? 'done' : 'next'}>The {CALLS} a word calls, at that pace<span>{last ? secs(last.ms * CALLS) : 'the experts’ work'}</span></li>
        </ol>
        <div className={s.acts}>
          <button type="button" className={`btn ${last ? 'btn-ghost' : 'btn-primary'}`} onClick={run} disabled={busy}>{busy ? 'Running it' : st.at === 'error' ? 'Try again' : last ? 'Run another' : 'Run one'}</button>
          {last && <button type="button" className="btn btn-ghost" onClick={() => void keep()}>Save its portrait</button>}
          {post && <a className="btn btn-primary" href={post} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post it</a>}
        </div>
        {st.at === 'error' ? <p className={s.bad} role="alert">{st.why}</p>
          : <p className={s.note}>{ran.length > 1 ? `${ran.length} of them have run in this tab so far. ` : ''}Downloads about 16 MB each time. The question is made up, because the rest of the model isn’t here. The last line is the experts’ part of a word on one core, if all of them were in memory.</p>}
      </div>
    </div>
  );
}
