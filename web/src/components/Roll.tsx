'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { onSeen, reducedMotion } from '@/lib/seen';

const CYCLES = 4;
const REST = 20;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const STRIP = Array.from({ length: CYCLES * 10 }, (_, i) => i % 10);
const isDigit = (c: string) => c >= '0' && c <= '9';
const at = (i: number) => `translateY(calc(${-i} * 1lh))`;
const useIso = typeof window === 'undefined' ? useEffect : useLayoutEffect;

type Props = {
  value: string | number;
  live?: boolean;
  spin?: boolean;
  /** Rolls as soon as it is there, for numbers in the first screen. */
  now?: boolean;
  delay?: number;
  className?: string;
};

export function Roll({ value, live = false, spin = false, now = false, delay = 0, className }: Props) {
  const text = String(value);
  const chars = text.split('');
  const root = useRef<HTMLSpanElement>(null);
  const prev = useRef<string | null>(null);
  const latest = useRef(text);
  const armed = useRef(false);
  latest.current = text;

  const strips = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[data-d]') ?? []);

  const roll = (from: (k: number) => number, extra: number, base: number, step: number) => {
    const list = strips();
    list.forEach((el, n) => {
      const k = list.length - 1 - n;
      const d = Number(el.dataset.d);
      const f = from(k);
      const steps = ((d - f + 10) % 10) + extra;
      el.getAnimations().forEach((a) => a.cancel());
      if (!steps) return;
      el.animate([{ transform: at(REST + d - steps) }, { transform: at(REST + d) }], {
        duration: base + k * step,
        delay: delay + k * (step / 2),
        easing: EASE,
        fill: 'backwards',
      });
    });
  };

  useIso(() => {
    const el = root.current;
    if (!el || reducedMotion()) return;
    if (now) { roll(() => 0, 10, 1100, 70); prev.current = latest.current; return; }
    armed.current = true;
    for (const s of strips()) s.style.transform = at(REST - 10);
    return onSeen(el, () => {
      armed.current = false;
      for (const s of strips()) s.style.transform = at(REST + Number(s.dataset.d));
      roll(() => 0, 10, 1100, 70);
      prev.current = latest.current;
    });
  }, []);

  useIso(() => {
    // A number that changes before it was seen still starts from zero, all of it.
    if (armed.current) for (const s of strips()) s.style.transform = at(REST - 10);
    if (prev.current === null || prev.current === text || armed.current) {
      if (!armed.current && prev.current === null) prev.current = text;
      return;
    }
    if (!live) { prev.current = text; return; }
    const old = prev.current;
    prev.current = text;
    if (reducedMotion()) return;
    const digitsFromRight = old.split('').filter(isDigit).reverse();
    roll((k) => Number(digitsFromRight[k] ?? 0), spin ? 10 : 0, spin ? 900 : 520, spin ? 45 : 30);
  }, [text]);

  return (
    <span ref={root} className={`roll ${className ?? ''}`}>
      <span className="sr-only">{text}</span>
      {chars.map((c, i) => {
        const key = chars.length - i;
        if (!isDigit(c)) return <span key={key} className="rch" aria-hidden="true">{c}</span>;
        const d = Number(c);
        return (
          <span key={key} className="rc" aria-hidden="true">
            <span className="rg">{c}</span>
            <span className="rw">
              <span className="rs" data-d={d} style={{ transform: at(REST + d) }}>
                {STRIP.map((n, j) => <i key={j}>{n}</i>)}
              </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}
