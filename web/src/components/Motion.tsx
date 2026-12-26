'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { onSeen, reducedMotion } from '@/lib/seen';

const REVEAL = '.kicker, .display, .lede, .panel, [data-r], [data-rows], [data-kids], [data-bars]';

function index(el: HTMLElement) {
  el.querySelectorAll<HTMLElement>('.w > span').forEach((w, i) => w.style.setProperty('--wi', String(i)));
  el.querySelectorAll<HTMLElement>(':scope tbody tr').forEach((tr, i) => tr.style.setProperty('--ri', String(Math.min(i, 12))));
  if (el.hasAttribute('data-kids')) Array.from(el.children).forEach((c, i) => (c as HTMLElement).style.setProperty('--ki', String(i)));
  el.querySelectorAll<HTMLElement>('[data-fill]').forEach((f, i) => f.style.setProperty('--fi', String(i)));
}

export function Motion() {
  const path = usePathname();

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('fx-on');
    const stops: Array<() => void> = [];

    if (!reducedMotion()) {
      document.querySelectorAll<HTMLElement>(REVEAL).forEach((el) => {
        // A page's own title comes in at the first paint, by the style sheet alone.
        if (el.tagName === 'H1' || el.classList.contains('in')) return;
        if (!el.hasAttribute('data-r') && el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
        el.setAttribute('data-r', '');
        index(el);
        stops.push(onSeen(el, () => el.classList.add('in')));
      });
    }

    const paint = () =>
      document.querySelectorAll<HTMLElement>('.lit').forEach((el) => {
        const box = el.getBoundingClientRect();
        el.style.setProperty('--lw', `${box.width.toFixed(1)}px`);
        el.querySelectorAll<HTMLElement>('.w > span').forEach((w) => w.style.setProperty('--lx', `${(w.getBoundingClientRect().left - box.left).toFixed(1)}px`));
      });
    paint();
    document.fonts?.ready.then(paint);
    window.addEventListener('resize', paint);
    stops.push(() => window.removeEventListener('resize', paint));

    const nav = document.querySelector<HTMLElement>('header.nav');
    const photos = Array.from(document.querySelectorAll<HTMLElement>('.photo img'));
    let queued = false;
    const frame = () => {
      queued = false;
      nav?.classList.toggle('stuck', window.scrollY > 24);
      if (reducedMotion()) return;
      const vh = window.innerHeight;
      for (const img of photos) {
        const box = img.parentElement?.getBoundingClientRect();
        if (!box || box.bottom < -200 || box.top > vh + 200) continue;
        const p = (box.top + box.height / 2 - vh / 2) / (vh + box.height);
        img.style.translate = `0 ${(p * -72).toFixed(1)}px`;
      }
    };
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(frame);
    };
    frame();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    const links = new Map<string, HTMLAnchorElement[]>();
    document.querySelectorAll<HTMLAnchorElement>('.nav-links a[href^="/#"]').forEach((a) => {
      const id = a.getAttribute('href')!.slice(2);
      links.set(id, [...(links.get(id) ?? []), a]);
    });
    const spy = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          for (const a of links.get(e.target.id) ?? []) {
            if (e.isIntersecting) a.setAttribute('aria-current', 'true');
            else a.removeAttribute('aria-current');
          }
        }
      },
      { rootMargin: '-45% 0px -50% 0px' },
    );
    links.forEach((_, id) => {
      const sec = document.getElementById(id);
      if (sec) spy.observe(sec);
    });

    return () => {
      stops.forEach((f) => f());
      spy.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [path]);

  return null;
}
