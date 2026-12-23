'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SAID, calledSeats } from '@/lib/firstWord';
import s from './FirstWord.module.css';

const LAYERS = 75, PER = 256, TOP = 8;
const RAMP = [[154, 107, 255], [108, 140, 255], [34, 181, 236], [63, 224, 164]];
const n = (v: number) => v.toLocaleString('en-US');
const MODELS = ['GLM-5.4', 'GLM-5.2'] as const, EVERY = Array.from({ length: LAYERS }, (_, l) => l);

function hue(i: number, of: number): number[] {
  const x = of < 2 ? 0 : (3 * i) / (of - 1), k = Math.min(2, Math.floor(x));
  return RAMP[k].map((v, q) => Math.round(v + (RAMP[k + 1][q] - v) * (x - k)));
}

/** The seats a GLM model called for each word of a real sentence, and the word it answered with. */
export function FirstWord() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [word, setWord] = useState<number | null>(null), [model, setModel] = useState<(typeof MODELS)[number]>('GLM-5.4');
  const run = SAID[model], stops = run.stops ?? EVERY, each = stops.length * TOP, looped = stops.length > LAYERS;
  const picks = useMemo(() => calledSeats(run), [run]);
  const shared = useMemo(() => {
    const seen = new Map<number, Set<number>>();
    picks.forEach((e, i) => { const l = stops[Math.floor(i / TOP) % stops.length], w = Math.floor(i / each), id = l * PER + e; seen.set(id, (seen.get(id) ?? new Set()).add(w)); });
    return run.words.map((_, w) => { const mine = [...seen.values()].filter((v) => v.has(w)); return { seats: mine.length, shared: mine.filter((v) => v.size > 1).length }; });
  }, [picks, run, stops, each]);

  useEffect(() => {
    const el = canvas.current!;
    const draw = () => {
      const box = el.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
      if (!W || !H) return;
      el.width = W; el.height = H;
      const c = el.getContext('2d')!, tall = box.width < 640;
      const across = tall ? PER : LAYERS, down = tall ? LAYERS : PER, gap = tall ? 0 : Math.max(1, W / across * 0.16);
      const cell = (l: number, e: number, grow: number) => {
        const [x, y] = tall ? [e, l] : [l, e], w = W / across, h = H / down, len = tall ? w : w - gap, thick = tall ? h * 0.72 : h, extra = grow * dpr;
        c.fillRect(x * w - (tall ? extra : 0), y * h - (tall ? 0 : extra), len + (tall ? 2 * extra : 0), thick + (tall ? 0 : 2 * extra));
      };
      c.clearRect(0, 0, W, H);
      c.fillStyle = 'rgba(206, 224, 255, 0.045)';
      for (let l = 0; l < LAYERS; l++) { const w = W / LAYERS, h = H / LAYERS; if (tall) c.fillRect(0, l * h, W, h * 0.72); else c.fillRect(l * w, 0, w - gap, H); }
      const paint = (w: number, alpha: number, grow: number) => {
        c.fillStyle = `rgba(${hue(w, run.words.length)}, ${alpha})`;
        stops.forEach((l, at) => { for (let k = 0; k < TOP; k++) cell(l, picks[w * each + at * TOP + k], grow); });
      };
      run.words.forEach((_, w) => { if (w !== word) paint(w, word === null ? 0.92 : 0.13, word === null ? 0.35 : 0); });
      if (word !== null) paint(word, 1, 0.9);
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [picks, word, run, stops, each]);

  const same = run.seats.word === run.original.word, close = Math.round(run.seats.chance * 100) === Math.round(run.original.chance * 100);
  const pct = (v: number) => `${(v * 100).toFixed(close ? 1 : 0)}%`;
  return (
    <div className={s.box}>
      <div className={s.head}>
        <div>
          <div className={s.modes} role="group" aria-label="Model">
            {MODELS.map((m) => <button key={m} type="button" aria-pressed={model === m} onClick={() => { setModel(m); setWord(null); }}>{m}</button>)}
          </div>
          <h3>{looped ? <><span className="nw">GLM-5.4</span> spoke through seats the day its weights opened</> : <>The first word <span className="nw">GLM-5.2</span> said through seats</>}</h3>
        </div>
        <p>We gave the model the start of a sentence and answered every expert it called with a packed seat. {same ? 'The untouched original, run beside it, picked the same word.' : `The untouched original, run beside it, said “${run.original.word.trim()}”.`}</p>
      </div>
      <div className={s.line} onPointerLeave={() => setWord(null)}>
        {run.words.map((w, i) => (
          <button key={i} type="button" aria-pressed={word === i} className={i + 1 === run.words.length || run.words[i + 1].startsWith(' ') ? s.apart : undefined} style={{ color: `rgb(${hue(i, run.words.length)})`, opacity: word === null || word === i ? 1 : 0.42 }} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setWord(i); }} onFocus={() => setWord(i)} onBlur={() => setWord(null)} onClick={() => setWord(i)}>{w.trim()}</button>
        ))}
        <b>{run.seats.word.trim()}</b>
      </div>
      <canvas ref={canvas} className={s.map} role="img" aria-label={`The seats called for each word: 75 layers of 256 seats, ${n(run.calls)} calls in total.`} />
      <div className={s.ends}>
        <span>Layer 3</span>
        {looped && <span className={s.twice} style={{ left: `${(23 / LAYERS) * 100}%`, width: `${(28 / LAYERS) * 100}%` }}>The middle 28, asked twice for every word</span>}
        <span>Layer 77</span>
      </div>
      <p className={s.note} aria-live="polite">
        {word === null
          ? <><b>{n(run.calls)}</b> calls to <b>{n(run.distinct)}</b> different seats, out of 19,200. Pick a word to see its seats.</>
          : <><b>{run.words[word].trim()}</b> {looped ? <>made <b>{n(each)}</b> calls to <b>{n(shared[word].seats)}</b> seats: 8 in each layer, and 8 more in the middle 28 on the way round again.</> : <>called <b>{n(each)}</b> seats, 8 in each layer.</>} <b>{n(shared[word].shared)}</b> of them also answered for another word.</>}
      </p>
      <dl className={s.facts}>
        <div><dt>{pct(run.seats.chance)}</dt><dd>how sure the model was of “{run.seats.word.trim()}” with every expert answered by a seat</dd></div>
        <div><dt>{pct(run.original.chance)}</dt><dd>how sure the original was {same ? 'of the same word' : 'of its own word'}, on its full-size weights</dd></div>
        <div><dt>1 layer</dt><dd>held at a time by one rented server, so this word took {looped ? 'an hour and a half. GLM-5.4 doesn’t answer live yet' : 'over two hours'}</dd></div>
      </dl>
    </div>
  );
}
