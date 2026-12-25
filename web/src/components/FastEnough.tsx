'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { brand } from '@/lib/brand';
import { fits, WHOLE_GB, type RunModel } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { step } from '@/lib/step';
import { RIGHT } from '@/lib/trial';
import { ask, hire, room } from '@/lib/trialRun';
import s from './FastEnough.module.css';

const RUN_MS = 2200, HUES = ['#9a6bff', '#5b7cff', '#22b5ec', '#3fe0a4'];
const whole = (x: number) => Math.round(x).toLocaleString('en-US');
/** Seconds the way a stopwatch shows them. */
const secs = (x: number) => x.toFixed(x < 10 ? 2 : 1);
/** Milliseconds below a second, with one digit where a whole one would say too little. */
const short = (x: number) => (x >= 1 ? `${secs(x)} seconds` : x * 1000 < 9.95 ? `${(x * 1000).toFixed(1)} ms` : `${whole(x * 1000)} ms`);

type Timed = { rate: number; cores: number; same: boolean };
type State = { at: 'idle' | 'error' } | { at: 'work'; done: number } | { at: 'done'; r: Timed };

/** A square a call, 8 under each other for every trip through the model, in the order the calls are made. */
function Calls({ trips, done, strips, id, className }: { trips: number; done: number; strips: number; id: string; className: string }) {
  const across = Math.ceil(trips / strips), tall = GLM.topK + 1.2;
  return (
    <svg className={className} viewBox={`0 0 ${across} ${strips * tall - 1.2 - 0.16}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-one`} width="1" height="1" patternUnits="userSpaceOnUse"><rect width="0.84" height="0.84" rx="0.12" fill="#fff" /></pattern>
        <linearGradient id={`${id}-hue`} gradientUnits="userSpaceOnUse" x1="0" x2={across}>{HUES.map((c, i) => <stop key={c} offset={i / 3} stopColor={c} />)}</linearGradient>
        <mask id={`${id}-squares`}><rect width={across} height={GLM.topK} fill={`url(#${id}-one)`} /></mask>
      </defs>
      {Array.from({ length: strips }, (_, i) => {
        const here = Math.min(across, trips - i * across), lit = Math.max(0, Math.min(here, done - i * across));
        return <g key={i} transform={`translate(0 ${(i * tall).toFixed(2)})`} mask={`url(#${id}-squares)`}><rect width={here} height={GLM.topK} className={s.dark} /><rect width={lit} height={GLM.topK} fill={`url(#${id}-hue)`} /></g>;
      })}
    </svg>
  );
}

/** Times this browser on as many calls as one word makes, with a made-up expert of the model's size, and says what the memory somebody picked leaves of that. */
export function FastEnough({ model, memory, mine }: { model: RunModel; memory: number; mine: number }) {
  const { name, calls, path } = model, trips = calls / GLM.topK, { alone, computers } = fits(memory);
  const [st, setSt] = useState<State>({ at: 'idle' }), [clock, setClock] = useState(0);
  const crew = useRef<Worker[]>([]), turn = useRef(0);
  const dismiss = () => { for (const w of crew.current) w.terminate(); crew.current = []; };
  useEffect(() => () => { turn.current++; dismiss(); }, []);

  const run = async () => {
    const my = ++turn.current, live = () => my === turn.current, one = () => { const w = hire(); crew.current.push(w); return w; };
    dismiss();
    setClock(0);
    setSt({ at: 'work', done: 0 });
    step('timed');
    try {
      const { cores, copies } = room(), first = one(), ready = await ask(first, { do: 'load', copies });
      if (ready.at !== 'ready' || !live()) return;
      const rest = Array.from({ length: cores - 1 }, one);
      await Promise.all(rest.map((w) => ask(w, { do: 'load', copies, kernel: ready.kernel })));
      const ran = await Promise.all([first, ...rest].map((w, i) => ask(w, { do: 'run', ms: RUN_MS }, i ? undefined : (_, ms) => { if (live()) setSt({ at: 'work', done: Math.min(1, ms / RUN_MS) }); })));
      if (live()) setSt({ at: 'done', r: { rate: ran.reduce((sum, r) => sum + (r.at === 'ran' ? (r.calls / r.ms) * 1000 : 0), 0), cores, same: ready.print === RIGHT } });
    } catch {
      if (live()) setSt({ at: 'error' });
    } finally {
      if (live()) dismiss();
    }
  };

  const r = st.at === 'done' ? st.r : null, word = r ? calls / r.rate : 0;
  // One word again at the speed that was measured, in real time.
  useEffect(() => {
    if (!word) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setClock(word);
    const from = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(word, (now - from) / 1000);
      setClock(t);
      if (t < word) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [word]);

  const through = !!r && clock >= word, done = word ? Math.floor((clock / word) * trips + 1e-9) : 0, busy = st.at === 'work' || (!!r && !through);
  const post = r && `${name} makes ${calls} calls to its experts for every word.\n\nMy computer worked through that many in ${secs(word)} seconds, in a browser tab. ${word <= 1 && !alone ? `Fast enough. It just hasn't got ${Math.round(WHOLE_GB)} GB of memory.` : `On ${r.cores} core${r.cores > 1 ? 's' : ''}.`}\n\nHow long does yours take? @quorumchamber`;
  return (
    <section className={`panel ${s.box}`} aria-labelledby="fast">
      <h2 id="fast">Is yours fast enough?</h2>
      <p className={s.says}>{name} makes {calls} calls to its experts for every word it writes. See how long your computer needs for that many. Nothing is downloaded.</p>
      <div className={s.row}>
        <p className={s.big} aria-live="off"><b className="num">{secs(clock)}</b><span>{r ? `seconds for the experts of one word, on ${r.cores} core${r.cores > 1 ? 's' : ''}` : 'seconds for the experts of one word'}</span></p>
        <button type="button" className={`btn ${r && through ? 'btn-ghost' : 'btn-primary'}`} onClick={run} disabled={busy}>{st.at === 'work' ? (st.done ? 'Timing your cores' : 'Making an expert') : r ? 'Time it again' : 'Time my computer'}</button>
      </div>
      <Calls trips={trips} done={done} strips={1} id="calls-wide" className={s.wide} />
      <Calls trips={trips} done={done} strips={3} id="calls-tall" className={s.tall} />
      <div className={s.after} role="status">
        {st.at === 'error' && <p>This browser couldn’t run it. A current Chrome, Edge, Firefox or Safari can.</p>}
        {r && through && (alone
          ? <p>All of {name} fits in {memory} GB, and your computer keeps up with its experts. You could run it on your own.</p>
          : <>
            <p><b>{word <= 1 ? 'Your computer is fast enough. It isn’t big enough.' : 'All of them is a lot for one computer. Nobody needs to do all of them.'}</b> The whole model takes {Math.round(WHOLE_GB)} GB, and you picked {memory}. Keep only the experts that fit, let {whole(computers - 1)} more computer{computers > 2 ? 's' : ''} like yours keep the others, and your part of a word is about {mine} call{mine > 1 ? 's' : ''}: <b>{short(mine / r.rate)}</b> of work.</p>
            <p className={s.go}><Link href="/sit/" className="btn btn-primary">Take a seat in the live model</Link><a className="btn btn-ghost" href={`https://x.com/intent/post?text=${encodeURIComponent(post!)}&url=${encodeURIComponent(`${brand.site}${path}`)}`} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post my result</a></p>
          </>)}
      </div>
      <p className="note">The expert it works on is made up, in the exact shape of a real one at 4 bits, so this isn’t {name} answering.{r?.same ? ' Your computer’s result was the same as ours, byte for byte.' : ''} It times the experts, not the part of the model every word shares. Between computers a word also crosses the internet {trips} times, which usually takes longer than the math. The live model is OLMoE, a much smaller one.</p>
    </section>
  );
}
