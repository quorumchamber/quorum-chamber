'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RIGHT } from '@/lib/trial';
import type { Ask, Tell } from '@/lib/trial.worker';
import { Roll } from './Roll';
import s from './SeatTrial.module.css';

type Result = { one: number; all: number; cores: number; print: string; card: { rate: number; print: string } | null };
type State = { at: 'idle' } | { at: 'load' } | { at: 'one' | 'all' | 'card'; cores: number; calls: number; done: number } | { at: 'done'; r: Result } | { at: 'error' };

const RUN_MS = 1800;
const PHASES = ['one', 'all', 'card'] as const;
const n = (v: number) => Math.round(v).toLocaleString('en-US');

/** Cores to use and copies of the seat for each: a phone gets fewer, because every copy is 20 MB. */
function room(): { cores: number; copies: number } {
  const cores = Math.max(1, navigator.hardwareConcurrency || 1), gb = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return matchMedia('(pointer: coarse)').matches || gb <= 4 ? { cores: Math.min(4, cores), copies: 1 } : { cores: Math.min(8, cores), copies: 3 };
}

/** Sends one message and waits for the answer that ends it. */
const ask = (w: Worker, m: Ask, onRunning?: (calls: number, ms: number) => void) => new Promise<Extract<Tell, { at: 'ready' | 'ran' | 'none' }>>((ok, no) => {
  w.onmessage = ({ data }: MessageEvent<Tell>) => (data.at === 'running' ? onRunning?.(data.calls, data.ms) : ok(data));
  w.onerror = () => no(new Error('the worker stopped'));
  w.postMessage(m);
});

export function SeatTrial() {
  const [st, setSt] = useState<State>({ at: 'idle' });
  const crew = useRef<Worker[]>([]);
  const turn = useRef(0);
  const dismiss = () => { for (const w of crew.current) w.terminate(); crew.current = []; };
  useEffect(() => () => { turn.current++; dismiss(); }, []);

  const run = useCallback(async () => {
    const mine = ++turn.current, live = () => mine === turn.current;
    dismiss();
    setSt({ at: 'load' });
    const hire = () => { const w = new Worker(new URL('../lib/trial.worker.ts', import.meta.url), { type: 'module' }); crew.current.push(w); return w; };
    try {
      const { cores, copies } = room(), first = hire(), ready = await ask(first, { do: 'load', copies });
      if (ready.at !== 'ready') return;
      const timed = async (at: 'one' | 'all', ws: Worker[]) => {
        const so = ws.map(() => 0);
        const rs = await Promise.all(ws.map((w, i) => ask(w, { do: 'run', ms: RUN_MS }, (calls, ms) => {
          so[i] = calls;
          if (live()) setSt({ at, cores: ws.length, calls: so.reduce((a, b) => a + b, 0), done: Math.min(1, ms / RUN_MS) });
        })));
        return rs.reduce((sum, r) => sum + (r.at === 'ran' ? (r.calls / r.ms) * 1000 : 0), 0);
      };
      const one = await timed('one', [first]);
      let all = one;
      if (cores > 1) {
        if (!live()) return;
        const rest = Array.from({ length: cores - 1 }, hire);
        await Promise.all(rest.map((w) => ask(w, { do: 'load', copies, kernel: ready.kernel })));
        all = await timed('all', [first, ...rest]);
      }
      if (!live()) return;
      dismiss();
      setSt({ at: 'card', cores, calls: 0, done: 0 });
      const c = await ask(hire(), { do: 'card', ms: RUN_MS }, (calls, ms) => { if (live()) setSt({ at: 'card', cores, calls, done: Math.min(1, ms / RUN_MS) }); });
      const card = c.at === 'ran' && c.print ? { rate: (c.calls / c.ms) * 1000, print: c.print } : null;
      if (live()) setSt({ at: 'done', r: { one, all, cores, print: ready.print, card } });
    } catch {
      if (live()) setSt({ at: 'error' });
    } finally {
      if (live()) dismiss();
    }
  }, []);

  const running = st.at === 'one' || st.at === 'all' || st.at === 'card' ? st : null, busy = st.at === 'load' || !!running;
  const r = st.at === 'done' ? st.r : null, agree = r?.print === RIGHT && (!r.card || r.card.print === RIGHT);
  const says = st.at === 'load' ? 'Making a 20 MB seat' : st.at === 'one' ? 'Answering on one core' : st.at === 'all' ? `Answering on ${st.cores} cores` : st.at === 'card' ? 'Now the graphics card, if this browser will lend it' : st.at === 'error' ? 'This browser couldn’t run it. A current Chrome, Edge, Firefox or Safari can.' : r ? '6,144 numbers in and 6,144 out, every call' : 'Takes a few seconds';
  const post = r && `https://x.com/intent/post?text=${encodeURIComponent(`My computer just worked a GLM-5.2 size seat in a browser tab.\n\n${(1000 / r.one).toFixed(2)} ms a call\n${n(r.all)} calls a second${r.cores > 1 ? ` on ${r.cores} cores` : ''}${r.card && agree ? `\n${n(r.card.rate)} on the graphics card, same bytes` : ''}\n\nWhat does yours do? @quorumchamber`)}&url=${encodeURIComponent('https://quorumchamber.com/seat/#try')}`;

  return (
    <div className={`panel ${s.trial}`}>
      <div className={s.top}>
        <p className={s.count}>
          <span className="num">{r ? (1000 / r.one).toFixed(2) : running ? n(running.calls) : '0'}</span>
          <span className={s.unit}>{r ? 'ms a call, on one core' : 'calls answered'}</span>
        </p>
        <button type="button" className={`btn ${r ? 'btn-ghost' : 'btn-primary'}`} onClick={run} disabled={busy}>{r || st.at === 'error' ? 'Run it again' : busy ? 'Running' : 'Run a seat'}</button>
      </div>
      <div className={s.bar} aria-hidden="true"><i style={{ transform: `scaleX(${r ? 1 : running ? (PHASES.indexOf(running.at) + running.done) / PHASES.length : 0})` }} /></div>
      <p className={s.says} role="status">{says}</p>
      <dl className={s.out}>
        <div><dt>One core</dt><dd className="num">{r ? <Roll live value={n(r.one)} /> : '–'}</dd><dd className={s.small}>calls a second</dd></div>
        <div><dt>{r && r.cores > 1 ? `${r.cores} cores` : 'Several cores'}</dt><dd className="num">{r && r.cores > 1 ? <Roll live value={n(r.all)} /> : '–'}</dd><dd className={s.small}>calls a second</dd></div>
        <div><dt>Graphics card</dt><dd className="num">{r?.card ? <Roll live value={n(r.card.rate)} /> : '–'}</dd><dd className={s.small}>{r && !r.card ? 'not offered by this browser' : 'calls a second'}</dd></div>
        <div><dt>Fingerprint of its answer</dt><dd className={s.print}>{r ? (r.print === RIGHT && r.card ? r.card.print : r.print) : '–'}</dd><dd className={`${s.small} ${agree ? s.same : ''}`}>{r ? (agree ? (r.card ? 'the same from both, and from our node' : 'same bytes as our own node') : 'differs from our own node') : 'should match our own node'}</dd></div>
      </dl>
      {post && <a className={`btn btn-ghost ${s.post}`} href={post} target="_blank" rel="noreferrer">Post your result</a>}
      <p className="note">The numbers in this seat are made up, in the exact shape of a GLM-5.2 expert. It measures the work and isn’t GLM-5.2 answering. A real call also crosses the internet, which usually takes longer than the arithmetic.</p>
    </div>
  );
}
