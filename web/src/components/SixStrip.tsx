'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { EMPTY, OF, board, layerOf, type Board } from '@/lib/six';
import { SixCells } from './SixCells';
import { Words } from './Words';
import s from './SixStrip.module.css';

/** The front page's way to the 600 experts, with the board as it is right now. */
export function SixStrip() {
  const [b, setB] = useState<Board>(EMPTY), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let near = false, gone = false;
    const look = async () => { if (!near || document.hidden) return; const got = await board(); if (got && !gone) setB(got); };
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; void look(); }, { rootMargin: '400px' }), t = setInterval(() => void look(), 20_000);
    if (box.current) io.observe(box.current);
    return () => { gone = true; io.disconnect(); clearInterval(t); };
  }, []);
  const all = b.done === OF;
  return (
    <section ref={box} id="word" className={`section ${s.six}`} aria-label="GLM-5.2’s word, answered by browsers">
      <div className="wrap">
        <div className={s.top}>
          <h2 className="display"><span><Words>Put a piece of GLM-5.2</Words></span> <span className="lit"><Words>in this browser.</Words></span></h2>
          <div>
            <p className="lede">It asked 600 of its experts for one word. We’re having every one of them answered again by somebody’s browser. {all ? 'All 600 are in, and you can still answer one.' : b.done ? `${b.done} are in, and the next one is at layer ${layerOf(b.cells)}.` : 'The first one is still free.'}</p>
            <div className={s.acts}><Link href="/600/" className="btn btn-primary">Take an expert</Link><span>No wallet, nothing to install</span></div>
          </div>
        </div>
        <SixCells b={b} strip />
        <p className={s.said}>A quorum is the minimum number of <b>members</b></p>
      </div>
    </section>
  );
}
