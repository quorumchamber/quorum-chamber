'use client';

import { useEffect, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { rng } from '@/lib/hemi';
import { R } from '@/lib/rehearsal';
import s from './Split.module.css';

const RINGS = GLM.sparse;
const PER = GLM.experts;

type Step = { at: number; title: string; body: string; note?: string };

const STEPS: Step[] = [
  {
    at: 0,
    title: '19,200 seats',
    body: 'GLM-5.2 has 75 expert layers with 256 experts in each. Quorum turns every one of those experts into a seat, one ring per layer: 19,200 seats, about 20 MB each.',
  },
  {
    at: 0.2,
    title: 'Your machine is the floor',
    body: 'The floor keeps the 10 GB every token needs: embeddings, attention, the routers, the shared experts, the context. Your words, your tokens and your conversation stay on it.',
  },
  {
    at: 0.4,
    title: 'One token, 75 rings',
    body: 'At each layer the router on your floor picks 8 seats. Each of their holders gets one 12 KB vector and sends one back. The floor adds the answers in a fixed order and moves out a ring.',
    note: 'Seats lit here are illustrative. Measured routing is published once the chamber is live.',
  },
  {
    at: 0.66,
    title: 'The front bench',
    body: 'Routing is never even. The 960 busiest seats, the top 5%, form the front bench, and only wallets holding 0.1% of supply sit there. Calls on a shared seat split by holdings.',
    note: 'Front-bench placement here is illustrative; it is measured over a public prompt set.',
  },
  {
    at: 0.84,
    title: 'Same answer as one machine',
    body: 'The weights are identical wherever they sit and the floor sums in a fixed order, so the chamber matches one machine holding everything, bit for bit.',
  },
];

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const span = (p: number, a: number, b: number) => clamp((p - a) / (b - a));

type Geo = { w: number; h: number; cx: number; cy: number; r0: number; r1: number; dot: number };

function geometry(w: number, h: number): Geo {
  const r1 = Math.min(w * (w < 640 ? 0.6 : 0.47), h * 0.86);
  const r0 = r1 * 0.36;
  return { w, h, cx: w / 2, cy: h * 0.9, r0, r1, dot: Math.max(0.7, Math.min(1.9, (r1 / 640) * 1.9)) };
}

function seatPos(g: Geo, ring: number, i: number): [number, number] {
  const r = g.r0 + ((g.r1 - g.r0) * ring) / (RINGS - 1);
  const pad = 0.03;
  const a = Math.PI * (1 - pad) - (Math.PI * (1 - 2 * pad) * (i + 0.5)) / PER;
  return [g.cx + r * Math.cos(a), g.cy - r * Math.sin(a)];
}

/** Fixed, illustrative choices: 8 seats per ring for one token, and a front bench skewed toward a few experts. */
function plan() {
  const r = rng(52);
  const route: number[][] = [];
  for (let ring = 0; ring < RINGS; ring++) {
    const set = new Set<number>();
    while (set.size < GLM.topK) set.add(Math.floor(r() * PER));
    route.push([...set].sort((a, b) => a - b));
  }
  const weight = Array.from({ length: RINGS * PER }, (_, s) => {
    const e = s % PER, ring = Math.floor(s / PER);
    const hot = Math.sin(e * 0.37 + ring * 0.11) + Math.sin(e * 0.093 - ring * 0.05) * 0.8;
    return hot + r() * 1.6;
  });
  const order = weight.map((w, s) => [w, s] as const).sort((a, b) => b[0] - a[0]);
  const front = new Set(order.slice(0, GLM.front).map(([, s]) => s));
  return { route, front };
}

export function Split() {
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(0);
  const [layer, setLayer] = useState(0);

  useEffect(() => {
    const el = root.current!, cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const { route, front } = plan();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let g: Geo = geometry(1, 1);
    let base: HTMLCanvasElement | null = null;
    let dpr = 1;
    let raf = 0;
    let last = -1;
    const monoFont = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';

    const build = () => {
      const rect = cv.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(rect.width * dpr);
      cv.height = Math.round(rect.height * dpr);
      g = geometry(rect.width, rect.height);
      base = document.createElement('canvas');
      base.width = cv.width;
      base.height = cv.height;
      const b = base.getContext('2d')!;
      b.scale(dpr, dpr);
      b.fillStyle = 'rgba(243, 236, 223, 0.34)';
      for (let ring = 0; ring < RINGS; ring++) {
        for (let i = 0; i < PER; i++) {
          const [x, y] = seatPos(g, ring, i);
          b.beginPath();
          b.arc(x, y, g.dot, 0, Math.PI * 2);
          b.fill();
        }
      }
      last = -1;
    };

    const draw = (p: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.scale(dpr, dpr);

      const assemble = ease(span(p, 0, 0.16));
      const floorIn = ease(span(p, 0.18, 0.3));
      const travel = span(p, 0.42, 0.64);
      const frontIn = ease(span(p, 0.68, 0.78));
      const frontOut = ease(span(p, 0.86, 0.94));
      const dim = Math.max(floorIn * 0.35, frontIn * (1 - frontOut) * 0.75);

      if (base) {
        ctx.save();
        const reach = g.r0 - 8 + (g.r1 - g.r0 + 16) * assemble;
        ctx.beginPath();
        ctx.arc(g.cx, g.cy, Math.max(0, reach), 0, Math.PI * 2);
        ctx.clip();
        ctx.globalAlpha = 1 - dim;
        ctx.drawImage(base, 0, 0, g.w, g.h);
        ctx.restore();
      }

      const rings = travel > 0 ? Math.min(RINGS, Math.floor(travel * RINGS) + 1) : 0;
      const routeFade = 1 - frontIn;
      if (rings > 0 && routeFade > 0) {
        const wave = g.r0 + ((g.r1 - g.r0) * (rings - 1)) / (RINGS - 1);
        if (travel < 1) {
          ctx.strokeStyle = `rgba(240, 207, 138, ${0.35 * routeFade})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(g.cx, g.cy, wave + 4, Math.PI, 0);
          ctx.stroke();
        }
        for (let ring = 0; ring < rings; ring++) {
          const fresh = ring === rings - 1 && travel < 1;
          for (const e of route[ring]) {
            const [x, y] = seatPos(g, ring, e);
            if (fresh) {
              ctx.strokeStyle = `rgba(240, 207, 138, ${0.28 * routeFade})`;
              ctx.lineWidth = 0.75;
              ctx.beginPath();
              ctx.moveTo(g.cx, g.cy - 6);
              ctx.lineTo(x, y);
              ctx.stroke();
            }
            ctx.fillStyle = `rgba(240, 207, 138, ${routeFade})`;
            ctx.beginPath();
            ctx.arc(x, y, g.dot * (fresh ? 2.6 : 1.7), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      const fa = frontIn * (1 - frontOut * 0.55);
      if (fa > 0) {
        ctx.fillStyle = `rgba(184, 68, 58, ${fa})`;
        for (const sId of front) {
          const [x, y] = seatPos(g, Math.floor(sId / PER), sId % PER);
          ctx.beginPath();
          ctx.arc(x, y, g.dot * 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (floorIn > 0) {
        const fh = Math.max(22, Math.min(30, g.r0 * 0.14));
        ctx.font = `${Math.round(fh * 0.5)}px ${monoFont}`;
        const fw = ctx.measureText('your floor · 10 GB').width + fh * 1.2;
        ctx.globalAlpha = floorIn;
        ctx.fillStyle = '#f3ecdf';
        ctx.fillRect(g.cx - fw / 2, g.cy - fh, fw, fh);
        ctx.fillStyle = '#14100c';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('your floor · 10 GB', g.cx, g.cy - fh / 2 + 1);
        ctx.globalAlpha = 1;
      }

      setLayer(travel > 0 && travel < 1 ? rings : travel >= 1 ? RINGS : 0);
      let idx = 0;
      STEPS.forEach((st, i) => { if (p >= st.at) idx = i; });
      setActive(idx);
    };

    const progress = () => {
      const r = el.getBoundingClientRect();
      const total = r.height - window.innerHeight;
      return total <= 0 ? 1 : clamp(-r.top / total);
    };

    const tick = () => {
      raf = 0;
      const p = reduce ? Math.round(progress() * 4) / 4 : progress();
      if (Math.abs(p - last) < 0.0005) return;
      last = p;
      draw(p);
    };
    const request = () => { if (!raf) raf = requestAnimationFrame(tick); };

    build();
    tick();
    const ro = new ResizeObserver(() => { build(); request(); });
    ro.observe(cv);
    window.addEventListener('scroll', request, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', request);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const run = R.runs[0];
  const st = STEPS[active];
  return (
    <section id="split" ref={root} className={s.split} aria-label="How the model splits into seats">
      <div className={s.stick}>
        <div className={`wrap ${s.head}`}>
          <p className="kicker"><i className="seat" aria-hidden="true" />How it splits</p>
          <p className={s.counter} aria-hidden="true">
            {active === 2 || layer > 0 ? <>layer <span className="num">{String(layer).padStart(2, '0')}</span> of 75 · <span className="num">{layer * 8}</span> seats called</> : <>&nbsp;</>}
          </p>
        </div>
        <div className={s.stage}>
          <canvas ref={canvas} className={s.canvas} role="img" aria-label="A hemicycle of 19,200 seats in 75 rings around the user's machine." />
          {active === 4 && (
            <div className={s.match}>
              <span>one machine <b className="mono">{run.fingerprintLocal}</b></span>
              <span>the chamber <b className="mono">{run.fingerprintSwarm}</b></span>
              <span className={s.matchNote}>Rehearsal fingerprints (toy model, 80 seats)</span>
            </div>
          )}
        </div>
        <div className={`wrap ${s.caption}`}>
          <div className={s.steps} aria-hidden="true">
            {STEPS.map((x, i) => <span key={x.title} className={i === active ? s.on : i < active ? s.done : ''} />)}
          </div>
          <div className={s.text} key={active}>
            <h2 className={`display ${s.title}`}>{st.title}</h2>
            <p className={s.body}>{st.body}</p>
            {st.note && <p className={s.note}>{st.note}</p>}
          </div>
        </div>
      </div>
      <div className="sr-only">
        {STEPS.map((x) => <p key={x.title}><strong>{x.title}</strong> {x.body}</p>)}
      </div>
    </section>
  );
}
