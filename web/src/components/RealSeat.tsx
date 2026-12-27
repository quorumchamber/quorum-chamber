'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GATE, SEAT, UP } from '@/data/portrait-7231';
import { NEURONS, READ_BYTES, REAL_SEATS, drawPortrait, makeSeat, neurons, placeOf, type Levels, type Made } from '@/lib/real';
import type { Ask, Tell } from '@/lib/trial.worker';
import s from './RealSeat.module.css';

type State = { at: 'idle' } | { at: 'find' | 'pack' | 'check' | 'answer' } | { at: 'read'; bytes: number } | { at: 'done'; speed: number } | { at: 'error'; why: string };

const RUN_MS = 1500, WIDE = 1280, TALL = 750, ORDER = ['find', 'read', 'pack', 'check', 'answer', 'done'] as const;
const n = (v: number) => Math.round(v).toLocaleString('en-US'), mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`, secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const level = (b: string) => Array.from(atob(b), (c) => c.charCodeAt(0) / 255), EMPTY: Levels = { gate: new Float64Array(NEURONS), up: new Float64Array(NEURONS) };
const anySeat = () => Math.floor(Math.random() * REAL_SEATS);

/** How many calls a second one core answers for this seat. */
async function speedOf(blob: Uint8Array<ArrayBuffer>, crew: Worker[]): Promise<number> {
  const w = new Worker(new URL('../lib/trial.worker.ts', import.meta.url), { type: 'module' });
  crew.push(w);
  const ask = (m: Ask) => new Promise<Tell>((ok, no) => { w.onmessage = ({ data }: MessageEvent<Tell>) => { if (data.at !== 'running') ok(data); }; w.onerror = () => no(new Error('the worker stopped')); w.postMessage(m); });
  await ask({ do: 'load', copies: 1, blob });
  const r = await ask({ do: 'run', ms: RUN_MS });
  return r.at === 'ran' ? (r.calls / r.ms) * 1000 : 0;
}

/** The portrait with its name under it, as a picture to keep. */
function card(levels: Levels, seat: number, print: string): Promise<Blob | null> {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, { layer, expert } = placeOf(seat), face = getComputedStyle(document.body).fontFamily;
  c.width = 1600; c.height = 900;
  g.fillStyle = '#05070d'; g.fillRect(0, 0, 1600, 900);
  drawPortrait(g, levels, 800, 700, 1240);
  g.fillStyle = '#edf1f7'; g.textBaseline = 'alphabetic'; g.font = `500 54px ${face}`; g.fillText(`GLM-5.2, layer ${layer}, expert ${expert}`, 60, 790);
  g.fillStyle = '#a7b1c0'; g.font = `400 28px ${face}`; g.fillText(`Seat ${n(seat)} of 19,200, made in a browser tab. Print ${print.slice(0, 12)}`, 60, 840);
  g.textAlign = 'right'; g.fillStyle = '#edf1f7'; g.font = `500 34px ${face}`; g.fillText('Quorum', 1540, 840);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}

export function RealSeat() {
  const [seat, setSeat] = useState<number | null>(null), [st, setSt] = useState<State>({ at: 'idle' }), [made, setMade] = useState<(Made & { seat: number }) | null>(null);
  const crew = useRef<Worker[]>([]), turn = useRef(0), canvas = useRef<HTMLCanvasElement>(null);
  const dismiss = () => { crew.current.forEach((w) => w.terminate()); crew.current = []; };
  useEffect(() => { const sent = new URLSearchParams(location.search).get('expert'); setSeat(sent && /^\d{1,5}$/.test(sent) && Number(sent) < REAL_SEATS ? Number(sent) : anySeat()); return () => { turn.current++; dismiss(); }; }, []);

  const ok = seat !== null && Number.isInteger(seat) && seat >= 0 && seat < REAL_SEATS, busy = !['idle', 'done', 'error'].includes(st.at);
  // One we made earlier, then empty seats while yours is on its way, then yours.
  useEffect(() => {
    const g = canvas.current!.getContext('2d')!;
    g.clearRect(0, 0, WIDE, TALL);
    drawPortrait(g, made ? neurons(made.blob) : busy ? EMPTY : { gate: level(GATE), up: level(UP) }, WIDE / 2, TALL - 72, WIDE - 128);
  }, [made, busy]);

  const make = useCallback(async () => {
    if (seat === null) return;
    const mine = ++turn.current, live = () => mine === turn.current;
    dismiss();
    setMade(null);
    try {
      const got = await makeSeat(seat, (p) => { if (live()) setSt(p); }, crew.current);
      if (!live()) return;
      setMade({ ...got, seat });
      if (!got.same) return setSt({ at: 'error', why: 'What arrived isn’t the expert Solana’s number stands for, so it can’t be a seat. Try again.' });
      setSt({ at: 'answer' });
      const speed = await speedOf(got.blob, crew.current);
      if (live()) setSt({ at: 'done', speed });
    } catch (e) {
      if (live()) setSt({ at: 'error', why: /could not read|fetch|load/i.test((e as Error).message) ? 'The model’s files could not be read just now. Check the connection and try again.' : 'This browser couldn’t make the seat. It needs about 400 MB of free memory for a moment.' });
    } finally {
      if (live()) dismiss();
    }
  }, [seat]);
  const keep = async () => {
    const png = made && await card(neurons(made.blob), made.seat, made.print);
    if (!png) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(png); a.download = `glm-5.2-seat-${made.seat}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const step = st.at === 'idle' || st.at === 'error' ? -1 : ORDER.indexOf(st.at);
  const mark = (i: number) => (step > i || st.at === 'done' ? 'done' : step === i || (i === 1 && step === 0) ? 'now' : 'next');
  const at = made ? placeOf(made.seat) : null, shown = placeOf(made?.seat ?? SEAT);
  const post = made && at && `https://x.com/intent/post?text=${encodeURIComponent(`I just made a real piece of GLM-5.2 in a browser tab${made.chain ? ' and it matches the number on Solana' : ''}: layer ${at.layer}, expert ${at.expert}.\n\nWhich one did you get? @quorumchamber`)}&url=${encodeURIComponent('https://quorumchamber.com/seat/#real')}`;

  return (
    <div id="real" className={`panel ${s.real}`} aria-busy={busy}>
      <figure className={s.face}>
        <div className={s.frame}>
          <canvas ref={canvas} width={WIDE} height={TALL} data-in={made ? '' : undefined} role="img" aria-label={busy && !made ? 'Empty seats' : `Portrait of expert ${shown.expert} of layer ${shown.layer}`} />
          {busy && !made && <i className={s.load} aria-hidden="true" style={{ transform: `scaleX(${st.at === 'read' ? st.bytes / READ_BYTES : st.at === 'find' ? 0 : 1})` }} />}
        </div>
        <figcaption>{busy && !made ? 'Its 2,048 neurons take their seats when it’s here.' : `Expert ${shown.expert} of layer ${shown.layer}, its 2,048 neurons in their seats. Colour is how large a neuron’s gate weights are, and size is its up weights.${made ? '' : ' Every expert looks different.'}`}</figcaption>
      </figure>
      <div className={s.side}>
        <h3>Make a real one</h3>
        <p>GLM-5.2 is split into 19,200 experts. Pick one and this tab reads it from the model authors’ own files, packs it into a seat and checks it against Solana.</p>
        <div className={s.pick}>
          <label htmlFor="real-seat">Seat</label>
          <input id="real-seat" type="number" autoComplete="off" inputMode="numeric" min={0} max={REAL_SEATS - 1} value={seat ?? ''} onChange={(e) => setSeat(e.target.value === '' ? null : Number(e.target.value))} disabled={busy} />
          <button type="button" onClick={() => setSeat(anySeat())} disabled={busy}>Another one</button>
        </div>
        <p className={s.where}>{seat === null ? '' : ok ? `Layer ${placeOf(seat).layer}, expert ${placeOf(seat).expert}` : 'Seats run from 0 to 19,199'}</p>
        <ol className={s.steps} role="status">
          <li data-at={mark(1)}>Read it<span>{st.at === 'read' ? `${(st.bytes / 1e6).toFixed(0)} of ${mb(READ_BYTES)}` : made ? `${mb(READ_BYTES)} in ${secs(made.readMs)}` : mb(READ_BYTES)}</span></li>
          <li data-at={mark(2)}>Pack it to four bits<span>{made ? `${mb(made.blob.length)} in ${secs(made.packMs)}` : '20.1 MB'}</span></li>
          <li data-at={mark(3)}>{made && !made.chain ? 'Check its fingerprint' : 'Check it on Solana'}<span className={made ? `${s.print} ${made.same ? s.same : s.off}` : undefined}>{made ? `${made.top.slice(0, 8)} ${made.same ? 'matches' : 'differs'}` : '15 hashes'}</span></li>
          <li data-at={mark(4)}>Answer on one core<span>{st.at === 'done' ? `${n(st.speed)} calls a second` : 'calls a second'}</span></li>
        </ol>
        <div className={s.acts}>
          <button type="button" className={`btn ${st.at === 'done' ? 'btn-ghost' : 'btn-primary'}`} onClick={() => void make()} disabled={busy || (seat !== null && !ok)}>{busy ? 'Making it' : st.at === 'error' ? 'Try again' : 'Make this seat'}</button>
          {st.at === 'done' && <button type="button" className="btn btn-ghost" onClick={() => void keep()}>Save its portrait</button>}
          {st.at === 'done' && post && <a className="btn btn-ghost" href={post} target="_blank" rel="noreferrer">Post it</a>}
        </div>
        {st.at === 'error' ? <p className={s.bad} role="alert">{st.why}</p> : <p className={s.note}>{st.at === 'done' && made?.chain ? <>Fifteen hashes took your seat to {made.top.slice(0, 8)}…{made.top.slice(-6)}, <a className="link" href="/word/#glm">the number on Solana</a> for all 19,200. </> : null}Downloads about 81 MB, so use wifi. GLM-5.2’s seats aren’t open to claim yet, and this one is gone when you close the tab. <a className="link" href="/600/">Give one something to answer</a>.</p>}
      </div>
    </div>
  );
}
