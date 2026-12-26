'use client';
import { useEffect } from 'react';
import { step, type Page } from '@/lib/step';

const from = () => {
  const host = document.referrer && new URL(document.referrer).hostname;
  if (!host || host === window.location.hostname) return;
  step(/^(t\.co|(.+\.)?(x|twitter)\.com)$/.test(host) ? 'fromx' : /(^|\.)(google|bing|duckduckgo|yandex|baidu|ecosia|brave|yahoo|naver)\./.test(host) ? 'fromsearch' : 'fromelse');
};

/** Counts that somebody opened this page, on a phone or not. Draws nothing. Then, once a visit: that they came from X, a search or
 * elsewhere, that they touched or typed anything, and that the page was in front of them for ten seconds. Programs that open pages do none of the last two. */
export function Came({ to }: { to: Page }) {
  useEffect(() => {
    step(window.matchMedia('(pointer: coarse)').matches ? `${to}-phone` : to);
    from();
    let seen = 0;
    const by = ['pointerdown', 'wheel', 'touchmove', 'keydown'] as const, off = () => by.forEach((e) => removeEventListener(e, touched));
    const touched = (e: Event) => { if (e.isTrusted) { step('touched'); off(); } };
    by.forEach((e) => addEventListener(e, touched, { passive: true }));
    const every = setInterval(() => { if (document.visibilityState === 'visible' && ++seen === 10) { step('stayed'); clearInterval(every); } }, 1000);
    return () => { off(); clearInterval(every); };
  }, [to]);
  return null;
}
