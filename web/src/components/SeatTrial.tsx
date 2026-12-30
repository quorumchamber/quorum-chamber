'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RIGHT } from '@/lib/trial';
import { best, drawTrial, lines, told, type Ran } from '@/lib/trial-picture';
import { ask, hire as worker, room } from '@/lib/trialRun';
import { Picture } from './Picture';
import { Roll } from './Roll';
import s from './SeatTrial.module.css';

type Result = { one: number; all: number; cores: number; print: string; card: { rate: number; print: string } | null };
type State = { at: 'idle' } | { at: 'load' } | { at: 'one' | 'all' | 'card'; cores: number; calls: number; done: number } | { at: 'done'; r: Result } | { at: 'error' };

const RUN_MS = 1800;
const PHASES = ['one', 'all', 'card'] as const;
const n = (v: number) => Math.round(v).toLocaleString('en-US');

export function SeatTrial() {
  const [st, setSt] = useState<State>({ at: 'idle' });
  const [beat, setBeat] = useState(0);
  useEffect(() => { const v = Number(new URLSearchParams(window.location.search).get('beat')); if (Number.isFinite(v) && v >= 1 && v <= 1e7) setBeat(Math.round(v)); }, []);
  const crew = useRef<Worker[]>([]);
  const turn = useRef(0);
  const dismiss = () => { for (const w of crew.current) w.terminate(); crew.current = []; };
  useEffect(() => () => { turn.current++; dismiss(); }, []);

  const run = useCallback(async () => {
    const mine = ++turn.current, live = () => mine === turn.current;
    dismiss();
    setSt({ at: 'load' });
    const hire = () => { const w = worker(); crew.current.push(w); return w; };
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
  const ran: Ran | null = r && { one: r.one, all: r.all, cores: r.cores, card: r.card && { rate: r.card.rate }, print: r.print === RIGHT && r.card ? r.card.print : r.print, same: agree };
  const draw = useCallback((c: HTMLCanvasElement, face: string, mono: string) => { if (ran) drawTrial(c, ran, face, mono); }, [st]);
  const top = ran && best(ran), won = !!top && !!beat && agree && top.rate > beat;
  const dare = !beat ? null : !top ? `A friend’s computer did ${n(beat)} seat calls a second. Press Run a seat and try to beat it.` : !agree ? 'This answer didn’t match our node’s bytes, so the run doesn’t count. Try it again.' : won ? `You beat your friend’s ${n(beat)} by ${n(top.rate - beat)} calls a second.` : `Your friend’s ${n(beat)} is still ahead, by ${n(beat - top.rate)} calls a second.`;

  return (
    <>
    <div className={`panel ${s.trial}`}>
      {dare && <p className={`${s.dare} ${won ? s.won : ''}`} role="status">{dare}</p>}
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
      <p className="note">The numbers in this seat are made up, in the exact shape of a GLM-5.2 expert. It measures the work and isn’t GLM-5.2 answering. A real call also crosses the internet, which usually takes longer than the arithmetic.</p>
    </div>
    {ran && top && (
      <Picture className={`panel ${s.picture}`} draw={draw} name={`quorum-seat-${Math.round(top.rate)}.png`} url={`https://quorumchamber.com/seat/?beat=${Math.round(top.rate)}#try`} title="Post your numbers" note="Drawn in this tab from your run. Nothing was sent anywhere."
        label={`A seat the size of GLM-5.2's: ${lines(ran).join(', ')}.`} text={told(ran, won ? beat : 0)}>
        Your three numbers on one card, with the fingerprint of the answer. The link that goes with it dares whoever opens it to beat your {n(top.rate)}.
      </Picture>
    )}
    </>
  );
}
