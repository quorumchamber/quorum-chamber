'use client';

import { useEffect, useRef } from 'react';
import { onSeen, reducedMotion } from '@/lib/seen';

const HEX = '0123456789abcdef';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const STATIC = /[\s.,:;()/·…×%-]/;

export function Decode({ text, className, delay = 0, live = false }: { text: string; className?: string; delay?: number; live?: boolean }) {
  const root = useRef<HTMLSpanElement>(null);
  const over = useRef<HTMLSpanElement>(null);
  const first = useRef(true);

  useEffect(() => {
    const box = root.current;
    const node = over.current;
    if (!box || !node || reducedMotion()) return;
    if (!first.current && !live) return;
    const pool = /^[0-9a-f\s.…]+$/.test(text) ? HEX : B58;
    let raf = 0;
    let t0 = 0;
    const per = Math.max(12, Math.min(32, 480 / text.length));
    const frame = (now: number) => {
      if (!t0) t0 = now;
      const age = now - t0 - (first.current ? delay : 0);
      let out = '';
      let busy = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (STATIC.test(c) || age > 140 + i * per) out += c;
        else { out += pool[(Math.random() * pool.length) | 0]; busy = true; }
      }
      node.textContent = out;
      if (busy) raf = requestAnimationFrame(frame);
      else { box.removeAttribute('data-busy'); first.current = false; }
    };
    const start = () => { box.setAttribute('data-busy', ''); raf = requestAnimationFrame(frame); };
    if (first.current) {
      box.setAttribute('data-busy', '');
      node.textContent = text.replace(/[^\s.,:;()/·…×%-]/g, () => pool[(Math.random() * pool.length) | 0]);
    }
    const stop = first.current ? onSeen(box, start) : (start(), () => {});
    return () => {
      stop();
      cancelAnimationFrame(raf);
      box.removeAttribute('data-busy');
    };
  }, [text, delay, live]);

  return (
    <span ref={root} className={`dec ${className ?? ''}`}>
      <span className="dec-t">{text}</span>
      <span ref={over} className="dec-s" aria-hidden="true" />
    </span>
  );
}
