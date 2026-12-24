'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import run from '@/data/poem.json';
import s from './Poem.module.css';

const LAYERS = 75, PER = 256, TOP = 8;
const RAMP = [[154, 107, 255], [108, 140, 255], [34, 181, 236], [63, 224, 164]];
const words = run.words, last = words.length - 1;
const hue = (i: number) => { const x = (3 * i) / last, k = Math.min(2, Math.floor(x)); return `rgb(${RAMP[k].map((v, q) => Math.round(v + (RAMP[k + 1][q] - v) * (x - k)))})`; };
const show = (w: unknown) => { const t = String(w); return t === '\n' ? 'a new line' : t.trim() || 'a space'; };
const pct = (v: number) => (v >= 0.995 ? '99%+' : v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);

/** Two lines of a poem as GLM-5.2 read them: what it expected after every word, with seats answering and without. */
export function Poem() {
  const canvas = useRef<HTMLCanvasElement>(null), [at, setAt] = useState(last), picks = useMemo(() => Uint8Array.from(atob(run.picks), (c) => c.charCodeAt(0)), []);
  const lines = useMemo(() => words.reduce<number[][]>((all, w, i) => { if (w.word === '\n') all.push([]); else all.at(-1)!.push(i); return all; }, [[]]), []);

  // A guess comes from the seats the word before it called.
  useEffect(() => {
    const el = canvas.current!;
    const draw = () => {
      const box = el.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
      if (!W || !H) return;
      el.width = W; el.height = H;
      const c = el.getContext('2d')!, w = W / LAYERS, h = H / PER, gap = Math.max(1, w * 0.16);
      c.fillStyle = 'rgba(206, 224, 255, 0.045)';
      for (let l = 0; l < LAYERS; l++) c.fillRect(l * w, 0, w - gap, H);
      const paint = (word: number, alpha: number, grow: number) => {
        c.globalAlpha = alpha; c.fillStyle = hue(word + 1);
        for (let l = 0; l < LAYERS; l++) for (let k = 0; k < TOP; k++) c.fillRect(l * w, picks[(word * LAYERS + l) * TOP + k] * h - grow * dpr, w - gap, h + 2 * grow * dpr);
      };
      for (let i = 0; i < last; i++) if (i !== at - 1) paint(i, 0.12, 0);
      paint(at - 1, 1, 1.1);
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [at, picks]);

  const { word, seats, original } = words[at], before = words.slice(0, at).map((w) => w.word).join('').split('\n').at(-1)!.trim();
  return (
    <div className={s.box}>
      <div className={s.poem} role="group" aria-label="The poem. Pick a word to see what the model expected there.">
        {lines.map((line, k) => (
          <p key={k}>
            {line.map((i) => {
              const { word: w, seats: g } = words[i], right = g.rank === 1;
              if (!i) return <span key={i} className={s.given}>{w}</span>;
              const apart = words[i + 1]?.word.startsWith(' ');
              return (
                <button key={i} type="button" aria-pressed={at === i} onClick={() => setAt(i)} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setAt(i); }}
                  className={`${apart ? s.apart : ''} ${right ? '' : s.missed}`} style={right ? { color: hue(i) } : undefined}
                  aria-label={right ? `${show(w)}: guessed` : `${show(w)}: it expected ${show(g.said[0][0])}`}>
                  {!right && <small aria-hidden="true">{show(g.said[0][0])}</small>}{w.trim()}
                </button>
              );
            })}
          </p>
        ))}
      </div>
      <div className={s.under}>
        <div className={s.guess} aria-live="polite">
          <p>{before ? <>After “<b>{before}</b>”</> : 'At the start of the line'} it expected</p>
          {([['With seats', seats], ['Original', original]] as const).map(([name, g]) => (
            <div key={name} className={s.side}>
              <span>{name}</span>
              <ol>
                {g.said.map(([w, c], k) => (
                  <li key={k} data-hit={w === word || undefined}><i style={{ width: `${Math.max(1.5, Number(c) * 100)}%`, background: w === word ? hue(at) : undefined }} /><b>{show(w)}</b><em>{pct(Number(c))}</em></li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <figure className={s.map}>
          <canvas ref={canvas} role="img" aria-label="75 layers of 256 seats. The 600 called just before this guess are lit." />
          <figcaption><span>Layer 3</span><span>The 600 seats called just before this guess</span><span>Layer 77</span></figcaption>
        </figure>
      </div>
    </div>
  );
}
