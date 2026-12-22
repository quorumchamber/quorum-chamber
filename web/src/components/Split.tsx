'use client';

import { useEffect, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { lastWordRoute, run as firstWord } from '@/lib/firstWord';
import { orbitXY, rng, type Orbit } from '@/lib/hemi';
import { R } from '@/lib/rehearsal';
import { spectrumRgba } from '@/lib/spectrum';
import { Decode } from './Decode';
import { Roll } from './Roll';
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
    body: 'The floor keeps the 18.5 GB every token needs: embeddings, attention, the gates, the shared experts, the context. Your words, your tokens and your conversation stay on it.',
  },
  {
    at: 0.4,
    title: 'One token, 75 rings',
    body: 'At each layer the gate on your floor picks 8 seats. Each of their holders gets one 12 KB vector and sends one back. The floor adds the answers in a fixed order and moves out a ring.',
    note: firstWord.draft ? 'Seats lit here are illustrative. Measured routing is published once the chamber is live.' : `These are the 600 seats GLM-5.2 really called to answer “${firstWord.words.join('')}”, on rented servers.`,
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

type Geo = Orbit & { w: number; h: number; dot: number };

function geometry(w: number, h: number): Geo {
  const r1 = Math.min(w, h) * 0.47;
  return { w, h, cx: w / 2, cy: h / 2, r0: r1 * 0.3, r1, rings: RINGS, perRing: PER, dot: Math.max(0.6, Math.min(1.35, r1 / 330)) };
}

function plan() {
  const r = rng(52);
  const route: number[][] = lastWordRoute() ?? [];
  for (let ring = route.length; ring < RINGS; ring++) {
    const set = new Set<number>();
    while (set.size < GLM.topK) set.add(Math.floor(r() * PER));
    route.push([...set].sort((a, b) => a - b));
  }
  const weight = Array.from({ length: RINGS * PER }, (_, id) => {
    const e = id % PER, ring = Math.floor(id / PER);
    const hot = Math.sin(e * 0.37 + ring * 0.11) + Math.sin(e * 0.093 - ring * 0.05) * 0.8;
    return hot + r() * 1.6;
  });
  const order = weight.map((w, id) => [w, id] as const).sort((a, b) => b[0] - a[0]);
  const front = new Set(order.slice(0, GLM.front).map(([, id]) => id));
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
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';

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
      b.strokeStyle = 'rgba(232, 238, 246, 0.05)';
      b.lineWidth = 1;
      for (const k of [0, 24, 49, 74]) {
        const rr = g.r0 + ((g.r1 - g.r0) * k) / (RINGS - 1);
        b.beginPath();
        b.arc(g.cx, g.cy, rr + 3, 0, Math.PI * 2);
        b.stroke();
      }
      b.fillStyle = 'rgba(232, 238, 246, 0.32)';
      for (let ring = 0; ring < RINGS; ring++) {
        for (let i = 0; i < PER; i++) {
          const [x, y] = orbitXY(g, ring, i);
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
      const dim = Math.max(floorIn * 0.4, frontIn * (1 - frontOut) * 0.7);

      if (base) {
        ctx.save();
        const reach = g.r0 - 6 + (g.r1 - g.r0 + 14) * assemble;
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
          ctx.strokeStyle = spectrumRgba((rings - 1) / RINGS, 0.4 * routeFade);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(g.cx, g.cy, wave + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        for (let ring = 0; ring < rings; ring++) {
          const fresh = ring === rings - 1 && travel < 1;
          for (const e of route[ring]) {
            const [x, y] = orbitXY(g, ring, e);
            if (fresh) {
              const grad = ctx.createLinearGradient(g.cx, g.cy, x, y);
              grad.addColorStop(0, 'rgba(233, 238, 246, 0)');
              grad.addColorStop(1, `rgba(233, 238, 246, ${0.6 * routeFade})`);
              ctx.strokeStyle = grad;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(g.cx, g.cy);
              ctx.lineTo(x, y);
              ctx.stroke();
            }
            ctx.fillStyle = fresh ? `rgba(255, 255, 255, ${routeFade})` : spectrumRgba(e / PER, routeFade);
            ctx.beginPath();
            ctx.arc(x, y, g.dot * (fresh ? 2.8 : 1.9), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      const fa = frontIn * (1 - frontOut * 0.55);
      if (fa > 0) {
        ctx.fillStyle = `rgba(242, 180, 90, ${fa})`;
        for (const id of front) {
          const [x, y] = orbitXY(g, Math.floor(id / PER), id % PER);
          ctx.beginPath();
          ctx.arc(x, y, g.dot * 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const core = g.r0 * 0.62;
      ctx.globalAlpha = 0.25 + floorIn * 0.75;
      ctx.strokeStyle = 'rgba(232, 238, 246, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, core, 0, Math.PI * 2);
      ctx.stroke();
      if (floorIn > 0) {
        ctx.fillStyle = `rgba(232, 238, 246, ${0.05 * floorIn})`;
        ctx.fill();
        const roomy = core * 1.6 >= 10 * 0.6 * 11;
        const label = roomy ? 'your floor' : 'floor';
        const fs = Math.max(9, Math.min(14, (core * 1.6) / (label.length * 0.6)));
        ctx.font = `${fs}px ${mono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#eef1f5';
        ctx.fillText(label, g.cx, g.cy - fs * 0.7);
        ctx.fillStyle = '#7d848f';
        ctx.fillText(`${GLM.floorGB} GB`, g.cx, g.cy + fs * 0.8);
      }
      ctx.globalAlpha = 1;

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
  return (
    <section id="split" ref={root} className={s.split} aria-label="How the model splits into seats">
      <div className={s.stick}>
        <div className={`wrap ${s.grid}`}>
          <div className={s.side}>
            <p className="kicker">How it splits</p>
            <ol className={s.steps}>
              {STEPS.map((x, i) => (
                <li key={x.title} className={i === active ? s.on : i < active ? s.done : ''} aria-current={i === active ? 'step' : undefined}>
                  <span className={s.idx}>{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h2 className={s.title}>{x.title}</h2>
                    {i === active && (
                      <div className={s.text}>
                        <p className={s.body}>{x.body}</p>
                        {x.note && <p className={s.note}>{x.note}</p>}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className={s.stage}>
            <canvas ref={canvas} className={s.canvas} role="img" aria-label="19,200 seats on 75 concentric rings around the user's machine." />
            <p className={s.counter} aria-hidden="true">
              {layer > 0 ? <>ring <Roll live value={String(layer).padStart(2, '0')} /> of 75 · <Roll live value={layer * 8} /> seats called</> : <>75 rings · 256 seats each</>}
            </p>
            {active === 4 && (
              <div className={s.match}>
                <span>one machine <b className="mono"><Decode text={run.fingerprintLocal} /></b></span>
                <span>the chamber <b className="mono"><Decode text={run.fingerprintSwarm} delay={140} /></b></span>
                <span className={s.matchNote}>Rehearsal fingerprints, toy model, 80 seats</span>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="sr-only">
        {STEPS.map((x) => <p key={x.title}><strong>{x.title}</strong> {x.body}</p>)}
      </div>
    </section>
  );
}
