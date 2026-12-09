type Fn = () => void;

const waiting = new Map<Element, Fn>();
let io: IntersectionObserver | null = null;

function observer() {
  if (io) return io;
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const fn = waiting.get(e.target);
        waiting.delete(e.target);
        io?.unobserve(e.target);
        fn?.();
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.01 },
  );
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
