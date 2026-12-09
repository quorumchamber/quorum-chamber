'use client';

import { useEffect, useRef, useState } from 'react';
import s from './docs.module.css';

export function Toc({ items }: { items: { id: string; text: string }[] }) {
  const [on, setOn] = useState(items[0]?.id ?? '');
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const els = items.map((h) => document.getElementById(h.id)).filter((e): e is HTMLElement => !!e);
    const pick = () => {
      const line = window.innerHeight * 0.3;
      let cur = els[0]?.id ?? '';
      for (const e of els) if (e.getBoundingClientRect().top < line) cur = e.id;
      setOn(cur);
    };
    pick();
    window.addEventListener('scroll', pick, { passive: true });
    return () => window.removeEventListener('scroll', pick);
  }, [items]);

  useEffect(() => {
    const ol = list.current;
    const a = ol?.querySelector<HTMLElement>(`[data-id="${on}"]`);
    if (!ol || !a || ol.scrollWidth <= ol.clientWidth) return;
    ol.scrollTo({ left: a.offsetLeft - 16, behavior: 'smooth' });
  }, [on]);

  return (
    <aside className={s.toc} aria-label="Contents">
      <p className={s.tocHead}>Contents</p>
      <ol ref={list}>
        {items.map((h) => (
          <li key={h.id} data-id={h.id} className={h.id === on ? s.tocOn : undefined}>
            <a href={`#${h.id}`} aria-current={h.id === on ? 'location' : undefined}>{h.text}</a>
          </li>
        ))}
      </ol>
    </aside>
  );
}
