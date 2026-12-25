'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { brand } from '@/lib/brand';
import { fits, modelsPath, percent, RUN, type RunModel } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { step } from '@/lib/step';
import { AtHome } from './AtHome';
import { FastEnough } from './FastEnough';
import { MemoryPick, useMemory } from './MemoryPick';
import { Roll } from './Roll';
import { WordMoves } from './WordMoves';
import s from './CanItRun.module.css';

const SPECTRUM = [[154, 107, 255], [91, 124, 255], [34, 181, 236], [63, 224, 164]];
const n = (x: number) => x.toLocaleString('en-US');

function hue(t: number, dim = 1) {
  const p = Math.min(0.9999, Math.max(0, t)) * 3, i = Math.floor(p), f = p - i;
  return `rgb(${SPECTRUM[i].map((c, k) => Math.round((c + (SPECTRUM[i + 1][k] - c) * f) * dim + 16 * (1 - dim))).join(' ')})`;
}

/** Every expert of the model as a dot, 75 layers of 256, dealt out to computers of one size. The first one is yours, in full color. */
function Dots({ seats }: { seats: number }) {
  const ref = useRef<HTMLCanvasElement>(null), shown = useRef(seats);
  useEffect(() => {
    const el = ref.current!, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const draw = (each: number) => {
      const cell = Math.max(2, Math.ceil(((el.clientWidth * devicePixelRatio) / GLM.experts) * 1.25)), dot = cell > 3 ? cell - 2 : cell - 1;
      if (el.width !== cell * GLM.experts) { el.width = cell * GLM.experts; el.height = cell * GLM.sparse; }
      const g = el.getContext('2d')!, last = Math.max(1, Math.ceil(GLM.seats / each) - 1), mine = Math.max(1, each / GLM.sparse - 1);
      g.clearRect(0, 0, el.width, el.height);
      for (let e = 0, was = -1; e < GLM.experts; e++, was = -1) {
        for (let l = 0; l < GLM.sparse; l++) {
          const who = Math.floor((e * GLM.sparse + l) / each);
          if (who !== was) { g.fillStyle = who ? hue(who / last, who % 2 ? 0.3 : 0.44) : hue(e / mine); was = who; }
          g.fillRect(e * cell, l * cell, dot, dot);
        }
      }
    };
    const from = shown.current, began = performance.now();
    const step = (now: number) => {
      const t = calm || from === seats ? 1 : Math.min(1, (now - began) / 520), at = Math.round(from + (seats - from) * (1 - (1 - t) ** 3));
      shown.current = at;
      draw(at);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    const watch = new ResizeObserver(() => draw(shown.current));
    watch.observe(el);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [seats]);
  return <canvas ref={ref} className={s.dots} role="img" aria-label={`${n(seats)} of ${n(GLM.seats)} experts on your computer, the others on computers like it`} />;
}

export function CanItRun({ model, children }: { model: RunModel; children: ReactNode }) {
  const [gb, choose] = useMemory<number>(16);
  const { alone, seats, share, computers } = fits(gb), mine = Math.round(share * model.calls);
  const says = alone
    ? `All of ${model.name} fits on my computer.\n\nIt has ${gb} GB of memory, and that's every one of its ${n(GLM.seats)} experts. How much fits on yours?`
    : `${percent(share)} of ${model.name}'s experts fit on my computer.\n\n${gb} GB of memory holds ${n(seats)} of the ${n(GLM.seats)}, and ${n(computers)} computers like mine would hold the whole model. How much fits on yours?`;
  return (
    <>
    <section className={`panel ${s.box}`} aria-label={`How much of ${model.name} your computer holds`}>
      <nav className={s.models} aria-label="Model">
        {Object.values(RUN).map((m) => <Link key={m.name} href={`${m.path}#${gb}gb`} scroll={false} aria-current={m.name === model.name ? 'page' : undefined}>{m.name}</Link>)}
      </nav>
      <MemoryPick legend="Your computer’s memory" gb={gb} choose={choose} />
      <div className={s.answer}>
        <p className={s.big}><b className="num"><Roll value={percent(share)} live /></b><span>{alone ? `of ${model.name} fits. You could hold it alone.` : `of ${model.name}’s experts fit. With ${n(computers - 1)} more like yours, all of it does.`}</span></p>
      </div>
      <Dots seats={seats} />
      <dl className={s.sums}>
        <div><dt>Experts you could hold</dt><dd className="num"><Roll value={n(seats)} live /><small> of {n(GLM.seats)}</small></dd></div>
        <div><dt>Computers like yours for all of it</dt><dd className="num"><Roll value={n(computers)} live /></dd></div>
        <div><dt>Of the {model.calls} calls a word makes, yours on average</dt><dd className="num"><Roll value={n(mine)} live /></dd></div>
      </dl>
      <div className={s.post}>
        <a className="btn btn-ghost" href={`https://x.com/intent/post?text=${encodeURIComponent(says)}&url=${encodeURIComponent(`${brand.site}${model.path}#${gb}gb`)}`} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post my result</a>
        {!alone && <Link href="/together/">Add your friends’ computers</Link>}
        <Link href={modelsPath(gb)}>See it for every big open model this year</Link>
      </div>
    </section>
    {children}
    <AtHome model={model} memory={gb} />
    <FastEnough model={model} memory={gb} mine={mine} />
    <WordMoves model={model} memory={gb} mine={mine} />
    </>
  );
}
