type Fn = () => void;

const waiting = new Map<Element, Fn>();
let io: IntersectionObserver | null = null;
let atEnd: (() => void) | null = null;

function fire(el: Element) {
  const fn = waiting.get(el);
  waiting.delete(el);
  io?.unobserve(el);
  fn?.();
}

function observer() {
  if (io) return io;
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) fire(e.target);
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.01 },
  );
  atEnd = () => {
    const doc = document.documentElement;
    if (window.scrollY + window.innerHeight < doc.scrollHeight - 4) return;
    for (const el of Array.from(waiting.keys())) if (el.getBoundingClientRect().top < window.innerHeight) fire(el);
  };
  window.addEventListener('scroll', atEnd, { passive: true });
  return io;
}

export function onSeen(el: Element, fn: Fn) {
  waiting.set(el, fn);
  observer().observe(el);
  return () => {
    waiting.delete(el);
    io?.unobserve(el);
  };
}

export function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
