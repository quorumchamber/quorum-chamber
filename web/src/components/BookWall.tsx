'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { pitchFor, READS } from '@/lib/book';
import { book, mineOf, part, remember, SEATS } from '@/lib/sit';
import { spectrumRgba } from '@/lib/spectrum';
import { EXPERTS } from '@/lib/which';
import s from './BookWall.module.css';

/** `paint`: a seat worked on a word just now. `at`: the word that is being read. */
export type Hand = { paint: (word: number, seat: number, mine: boolean) => void; at: (word: number) => void };
type Wall = { by: Uint16Array; mine: Set<number>; at: number };
type Shape = { pitch: number; cols: number; rows: number; dpr: number };

const n = (v: number) => v.toLocaleString('en-US'), EVERY_MS = 60_000, BARE = 'rgba(206, 224, 255, 0.13)';
const shapeOf = (width: number, words: number): Shape => { const pitch = pitchFor(width, words), cols = Math.max(1, Math.floor(width / pitch)); return { pitch, cols, rows: Math.ceil(words / cols), dpr: Math.min(3, window.devicePixelRatio || 1) }; };

/** Every word of the book as a mark, in the color of the seat that first worked on it. */
export function BookWall({ title, hand, sit }: { title: string; hand: Ref<Hand>; /** For somebody who only looks on so far. */ sit?: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLElement>(null), ring = useRef<HTMLElement>(null), wall = useRef<Wall>({ by: new Uint16Array(0), mine: new Set(), at: -1 }), shape = useRef<Shape | null>(null), text = useRef<string[] | null>(null);
  const [sum, setSum] = useState<{ words: number; done: number; mine: number } | null>(null), [point, setPoint] = useState<{ word: number; line: string } | null>(null);

  const cell = (g: CanvasRenderingContext2D, k: Shape, word: number, color: string) => { const d = k.dpr; g.fillStyle = color; g.clearRect((word % k.cols) * k.pitch * d, Math.floor(word / k.cols) * k.pitch * d, k.pitch * d, k.pitch * d); g.fillRect((word % k.cols) * k.pitch * d, Math.floor(word / k.cols) * k.pitch * d, (k.pitch - 1) * d, (k.pitch - 1) * d); };
  const colorOf = (word: number) => { const { by, mine } = wall.current; return !by[word] ? BARE : mine.has(word) ? '#ffffff' : spectrumRgba(((by[word] - 1) % EXPERTS) / (EXPERTS - 1), 0.95); };

  /** The ring goes around the word being read, or the one pointed at. */
  const show = useCallback((round?: number) => {
    const r = ring.current, k = shape.current, { at, by } = wall.current, word = round ?? at;
    if (!r) return;
    r.hidden = !k || word < 0 || word >= by.length;
    if (k && !r.hidden) r.style.transform = `translate(${((word % k.cols) + 0.5) * k.pitch - 0.5}px, ${(Math.floor(word / k.cols) + 0.5) * k.pitch - 0.5}px)`;
  }, []);
  const redraw = useCallback(() => {
    const c = cv.current, w = wall.current;
    if (!c || !w.by.length) return;
    const width = c.parentElement!.clientWidth, k = shapeOf(width, w.by.length);
    shape.current = k;
    c.width = k.cols * k.pitch * k.dpr; c.height = k.rows * k.pitch * k.dpr;
    c.style.width = `${k.cols * k.pitch}px`; c.style.height = `${k.rows * k.pitch}px`;
    const g = c.getContext('2d')!;
    for (let i = 0; i < w.by.length; i++) cell(g, k, i, colorOf(i));
    show();
  }, [show]);
  const count = useCallback(() => { const { by, mine } = wall.current; let done = 0; for (const x of by) if (x) done++; setSum({ words: by.length, done, mine: mine.size }); }, []);

  useImperativeHandle(hand, () => ({
    paint(word, seat, mine) {
      const w = wall.current;
      if (word < 0) return;
      if (mine) { w.mine.add(word); remember(w.mine); }
      if (word >= w.by.length || (w.by[word] && !mine)) return;
      const bare = !w.by[word];
      w.by[word] = seat + 1;
      const g = cv.current?.getContext('2d');
      if (g && shape.current) cell(g, shape.current, word, colorOf(word));
      setSum((v) => v && { ...v, done: v.done + Number(bare), mine: w.mine.size });
    },
    at(word) { if (word >= 0) { wall.current.at = word; show(); } },
  }), [show]);

  // It is loaded when somebody comes near it, and again every minute while it is on screen.
  useEffect(() => {
    let near = false, last = 0, gone = false;
    const load = async () => {
      if (!near || document.hidden || Date.now() - last < EVERY_MS) return;
      last = Date.now();
      const by = await book(), w = wall.current;
      if (gone || !by) return;
      // What was colored here a moment ago may not be in it yet.
      if (by.length === w.by.length) w.by.forEach((x, i) => { if (x && (!by[i] || w.mine.has(i))) by[i] = x; });
      // Those from an earlier visit are still mine.
      for (const x of mineOf(by)) w.mine.add(x);
      w.by = by;
      count(); redraw();
    };
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; void load(); }, { rootMargin: '600px' }), t = setInterval(() => void load(), 5_000), ro = new ResizeObserver(() => { if (cv.current && shape.current && shapeOf(cv.current.parentElement!.clientWidth, wall.current.by.length).cols !== shape.current.cols) redraw(); });
    if (box.current) { io.observe(box.current); ro.observe(box.current); }
    return () => { gone = true; io.disconnect(); ro.disconnect(); clearInterval(t); };
  }, [count, redraw]);

  const look = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const k = shape.current, r = e.currentTarget.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / (k?.pitch ?? 1)), y = Math.floor((e.clientY - r.top) / (k?.pitch ?? 1)), word = k && x >= 0 && x < k.cols ? y * k.cols + x : -1;
    if (word < 0 || word >= wall.current.by.length) return;
    show(word);
    text.current ??= (await fetch(`/${READS.id}.txt`).then((t) => (t.ok ? t.text() : ''), () => '')).trim().split(/\s+/);
    const from = Math.max(0, word - 5);
    setPoint({ word, line: text.current.slice(from, word + 7).join(' ') });
  };
  const by = point ? wall.current.by[point.word] : 0;

  return (
    <section ref={box} className={s.wall} data-on={sum ? '' : undefined}>
      <div className={s.head}>
        <h2>{!sum ? 'The whole book' : sum.done === sum.words ? 'The whole book is in color' : sum.done ? `${part(sum.done, sum.words).replace(/^l/, 'L')} of the whole book is in color` : 'The first word of the book is still free'}</h2>
        <p>These are all {n(sum?.words ?? READS.words)} words of {title}. The first seat to work on a word and match us to the byte gives it its color, and the word keeps it.</p>
      </div>
      <div className={s.canvas}>
        <canvas ref={cv} role="img" aria-label={sum ? `${n(sum.done)} of ${n(sum.words)} words have a color.` : 'The words of the book as marks.'} onPointerMove={(e) => void look(e)} onPointerDown={(e) => void look(e)} onPointerLeave={() => { setPoint(null); show(); }} />
        <i ref={ring} hidden aria-hidden="true" />
      </div>
      <div className={s.foot}>
        {sum && sit && <button type="button" className="btn btn-ghost" onClick={sit}>{sum.done ? 'Color your own words' : 'Color the first one'}</button>}
        <p className={s.line} role="status">
        {point ? <><q>{point.line}</q> <span>{by ? (wall.current.mine.has(point.word) ? 'Yours' : `Seat ${n((by - 1) % SEATS)}`) : 'Nobody yet'}</span></>
          : sum ? <>{sum.mine > 0 && <b>{n(sum.mine)} {sum.mine === 1 ? 'word is' : 'words are'} yours, in white. </b>}The ring is where it reads now. Touch a mark to see the words there.</> : ' '}
        </p>
      </div>
    </section>
  );
}
