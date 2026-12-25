'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SAID, calledSeats, type SaidModel, type SaidWord } from '@/lib/firstWord';
import s from './FirstWord.module.css';

const TOP = 8;
const RAMP = [[154, 107, 255], [108, 140, 255], [34, 181, 236], [63, 224, 164]];
const n = (v: number) => v.toLocaleString('en-US');
const MODELS = Object.keys(SAID) as SaidModel[];

function hue(i: number, of: number): number[] {
  const x = of < 2 ? 0 : (3 * i) / (of - 1), k = Math.min(2, Math.floor(x));
  return RAMP[k].map((v, q) => Math.round(v + (RAMP[k + 1][q] - v) * (x - k)));
}

/** The seats a model called for each word of a real sentence, and what it answered. */
export function FirstWord() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [word, setWord] = useState<number | null>(null), [model, setModel] = useState<SaidModel>('GLM-5.4'), [both, setBoth] = useState(false);
  const run: SaidWord = SAID[model], { layers, per, next } = run, stops = useMemo(() => run.stops ?? Array.from({ length: run.layers }, (_, l) => l), [run]), each = stops.length * TOP, looped = stops.length > layers;
  const picks = useMemo(() => calledSeats(run), [run]);
  const shared = useMemo(() => {
    const seen = new Map<number, Set<number>>();
    picks.forEach((e, i) => { const l = stops[Math.floor(i / TOP) % stops.length], w = Math.floor(i / each), id = l * per + e; seen.set(id, (seen.get(id) ?? new Set()).add(w)); });
    return run.words.map((_, w) => { const mine = [...seen.values()].filter((v) => v.has(w)); return { seats: mine.length, shared: mine.filter((v) => v.size > 1).length }; });
  }, [picks, run, stops, each, per]);

  // Where a word called the same expert on its way round again, as positions in `picks`; and how often another word's first lap would have named it.
  const laps = useMemo(() => {
    if (!looped) return null;
    const first = stops.map((l, at) => (stops.lastIndexOf(l) !== at ? at : -1)).filter((at) => at >= 0), hit = run.words.map(() => new Set<number>());
    let other = 0;
    run.words.forEach((_, w) => first.forEach((a) => {
      const b = stops.lastIndexOf(stops[a]), was = (v: number) => Array.from({ length: TOP }, (_, k) => picks[v * each + a * TOP + k]);
      for (let k = 0; k < TOP; k++) {
        const at = w * each + b * TOP + k, e = picks[at], i = was(w).indexOf(e);
        if (i >= 0) hit[w].add(at).add(w * each + a * TOP + i);
        run.words.forEach((_, v) => { if (v !== w && was(v).includes(e)) other++; });
      }
    }));
    const of = first.length * TOP, words = run.words.length;
    return { hit, same: hit.map((h) => h.size / 2), of, other: other / (of * words * (words - 1)) };
  }, [looped, picks, run, stops, each]);

  useEffect(() => {
    const el = canvas.current!;
    const draw = () => {
      const box = el.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
      if (!W || !H) return;
      el.width = W; el.height = H;
      const c = el.getContext('2d')!, tall = box.width < 640;
      const across = tall ? per : layers, down = tall ? layers : per, gap = tall ? 0 : Math.max(1, W / across * 0.16);
      const cell = (l: number, e: number, grow: number) => {
        const [x, y] = tall ? [e, l] : [l, e], w = W / across, h = H / down, len = tall ? w : w - gap, thick = tall ? h * 0.72 : h, extra = grow * dpr;
        c.fillRect(x * w - (tall ? extra : 0), y * h - (tall ? 0 : extra), len + (tall ? 2 * extra : 0), thick + (tall ? 0 : 2 * extra));
      };
      c.clearRect(0, 0, W, H);
      c.fillStyle = 'rgba(206, 224, 255, 0.045)';
      for (let l = 0; l < layers; l++) { const w = W / layers, h = H / layers; if (tall) c.fillRect(0, l * h, W, h * 0.72); else c.fillRect(l * w, 0, w - gap, H); }
      const paint = (w: number, alpha: number, grow: number) => {
        c.fillStyle = `rgba(${hue(w, run.words.length)}, ${alpha})`;
        stops.forEach((l, at) => { for (let k = 0; k < TOP; k++) cell(l, picks[w * each + at * TOP + k], grow); });
      };
      if (both && laps) {
        run.words.forEach((_, w) => paint(w, 0.13, 0));
        laps.hit.forEach((at, w) => {
          if (word !== null && word !== w) return;
          c.fillStyle = `rgb(${hue(w, run.words.length)})`;
          at.forEach((i) => cell(stops[Math.floor(i / TOP) % stops.length], picks[i], word === null ? 0.6 : 0.9));
        });
        return;
      }
      run.words.forEach((_, w) => { if (w !== word) paint(w, word === null ? 0.92 : 0.13, word === null ? 0.35 : 0); });
      if (word !== null) paint(word, 1, 0.9);
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [picks, word, run, stops, each, layers, per, both, laps]);

  const again = !laps ? 0 : word === null ? laps.same.reduce((a, b) => a + b, 0) : laps.same[word];
  const same = next?.seats.word === next?.original.word, close = !!next && Math.round(next.seats.chance * 100) === Math.round(next.original.chance * 100);
  const pct = (v: number) => `${(v * 100).toFixed(close ? 1 : 0)}%`;
  return (
    <div className={s.box}>
      <div className={s.head}>
        <div>
          <div className={s.modes} role="group" aria-label="Model">
            {MODELS.map((m) => <button key={m} type="button" aria-pressed={model === m} onClick={() => { setModel(m); setWord(null); }}>{m}</button>)}
          </div>
          <h3>{!next ? <><span className="nw">Qwen3 30B</span> answered a whole question through seats</> : looped ? <><span className="nw">GLM-5.4</span> spoke through seats the day its weights opened</> : <>The first word <span className="nw">GLM-5.2</span> said through seats</>}</h3>
        </div>
        {next
          ? <p>We gave the model the start of a sentence and answered every expert it called with a packed seat. {same ? 'The untouched original, run beside it, picked the same word.' : `The untouched original, run beside it, said “${next.original.word.trim()}”.`}</p>
          : <p>We asked it, “{run.question}” Every expert it called on the way was answered by a packed seat.</p>}
      </div>
      <div className={next ? s.line : `${s.line} ${s.whole}`} onPointerLeave={() => setWord(null)}>
        {run.words.map((w, i) => (
          <button key={i} type="button" aria-pressed={word === i} className={(next && i + 1 === run.words.length) || run.words[i + 1]?.startsWith(' ') ? s.apart : undefined} style={{ color: `rgb(${hue(i, run.words.length)})`, opacity: word === null || word === i ? 1 : 0.42 }} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setWord(i); }} onFocus={() => setWord(i)} onBlur={() => setWord(null)} onClick={() => setWord(i)}>{w.trim()}</button>
        ))}
        {next && <b>{next.seats.word.trim()}</b>}
      </div>
      <canvas ref={canvas} className={s.map} role="img" aria-label={`The seats called for each word: ${layers} layers of ${per} seats, ${n(run.calls)} calls in total.`} />
      <div className={s.ends}>
        <span>Layer {run.first}</span>
        {looped && <span className={s.twice} style={{ left: `${(23 / layers) * 100}%`, width: `${(28 / layers) * 100}%` }}>The middle 28, asked twice for every word</span>}
        <span>Layer {run.first + layers - 1}</span>
      </div>
      <p className={s.note} aria-live="polite">
        {both && laps
          ? <>{word === null ? 'On the second lap' : <><b>{run.words[word].trim()}</b> on its second lap</>}: <b>{n(again)}</b> of <b>{n(laps.of * (word === null ? run.words.length : 1))}</b> calls went to an expert the same word had just called. That&rsquo;s {Math.round((again / (laps.of * (word === null ? run.words.length : 1))) * 100)}%, and two different words agree {Math.round(laps.other * 100)}% of the time.</>
          : word === null
          ? <>{!next && 'Writing this took '}<b>{n(run.calls)}</b> calls to <b>{n(run.distinct)}</b> different seats, out of {n(layers * per)}. Pick a word to see its seats.</>
          : <><b>{run.words[word].trim()}</b> {looped ? <>made <b>{n(each)}</b> calls to <b>{n(shared[word].seats)}</b> seats: 8 in each layer, and 8 more in the middle 28 on the way round again.</> : <>called <b>{n(each)}</b> seats, 8 in each layer.</>} <b>{n(shared[word].shared)}</b> of them also answered for another word.</>}
      </p>
      {laps && <button type="button" className={`btn btn-ghost ${s.both}`} aria-pressed={both} onClick={() => setBoth(!both)}>{both ? 'Show every call' : 'Show who gets called on both laps'}</button>}
      {looped && <p className={s.kin}>Its 19,200 experts match GLM-5.2’s one for one, each still in the same seat. <Link className="link" href="/atlas/#glm-5.4">See how far each one moved</Link>, or <Link className="link" href="/run-glm-5-4/">how much of it your computer holds</Link>.</p>}
      {model === 'GLM-5.2' && <p className={s.kin}>The 600 calls behind that last word are being answered again, each by a visitor’s browser. <Link className="link" href="/600/">Take one of them</Link>.</p>}
      <dl className={s.facts}>
        {next ? <>
        <div><dt>{pct(next.seats.chance)}</dt><dd>how sure the model was of “{next.seats.word.trim()}” with every expert answered by a seat</dd></div>
        <div><dt>{pct(next.original.chance)}</dt><dd>how sure the original was {same ? 'of the same word' : 'of its own word'}, on its full-size weights</dd></div>
        <div><dt>1 layer</dt><dd>held at a time by one rented server, so this word took {looped ? 'an hour and a half. GLM-5.4 doesn’t answer live yet' : 'over two hours'}</dd></div>
        </> : <>
        <div><dt>29 GB</dt><dd>all 6,144 of its seats together, packed the way a holder would keep them</dd></div>
        <div><dt>8 GB</dt><dd>the memory of the one rented server that answered. It fetched each seat when a word called it</dd></div>
        <div><dt>11 minutes</dt><dd>to read the question and write this. Qwen3 30B doesn’t answer live yet</dd></div>
        </>}
      </dl>
    </div>
  );
}
