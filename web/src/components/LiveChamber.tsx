'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chamber, floor, oneMachine, type ChamberEvent } from '@/lib/chamber';
import { orbitXY, type Orbit } from '@/lib/hemi';
import { R } from '@/lib/rehearsal';
import { spectrumRgba } from '@/lib/spectrum';
import { TOY, encode, fingerprint, generate, show, type Route } from '@/lib/toy';
import s from './LiveChamber.module.css';
import { Decode } from './Decode';
import { Roll } from './Roll';
import { Words } from './Words';

type Liar = 'none' | 'early' | 'patient';
type Line = { id: number; tone: 'plain' | 'good' | 'bad'; text: string };
type Row = { label: string; held: number; seats: number; calls: number; checked: number; dropped: string | null; liar: boolean };

const RINGS = TOY.layers - TOY.dense;
const PER = TOY.experts;
const SUPPLY = 1_000_000_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LIARS: { id: Liar; label: string; hint: string }[] = [
  { id: 'none', label: 'Everyone honest', hint: 'Six holders, all answering truthfully.' },
  { id: 'early', label: 'Liar from the start', hint: 'Mallow fakes every answer. Probation should catch it before it is paid anything.' },
  { id: 'patient', label: 'Liar once trusted', hint: 'Mallow answers honestly through probation, then starts faking. Random checks have to find it, and the floor rewinds.' },
];

function geo(w: number, h: number): Orbit {
  const r1 = Math.min(w, h) * 0.45;
  return { cx: w / 2, cy: h / 2, r0: r1 * 0.44, r1, rings: RINGS, perRing: PER };
}

export function LiveChamber() {
  const cv = useRef<HTMLCanvasElement>(null);
  const [prompt, setPrompt] = useState(R.runs[0].prompt);
  const [liar, setLiar] = useState<Liar>('patient');
  const [busy, setBusy] = useState(false);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [caught, setCaught] = useState<number | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [log, setLog] = useState<Line[]>([]);
  const [chamberText, setChamberText] = useState('');
  const [machineText, setMachineText] = useState('');
  const [prints, setPrints] = useState<{ a: string; b: string } | null>(null);
  const [tokenAt, setTokenAt] = useState(0);
  const [rewinds, setRewinds] = useState(0);

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const w = rect.width, h = rect.height;
    const o = geo(w, h);
    const lit = new Set(routes.flatMap((r) => r.seats));
    const dot = Math.max(3, Math.min(6, o.r1 / 40));
    g.lineWidth = 1;
    for (let ring = 0; ring < RINGS; ring++) {
      g.strokeStyle = 'rgba(232, 238, 246, 0.06)';
      g.beginPath();
      g.arc(o.cx, o.cy, o.r0 + ((o.r1 - o.r0) * ring) / (RINGS - 1), 0, Math.PI * 2);
      g.stroke();
    }
    for (const seat of lit) {
      const [x, y] = orbitXY(o, Math.floor(seat / PER), seat % PER);
      const grad = g.createLinearGradient(o.cx, o.cy, x, y);
      grad.addColorStop(0, spectrumRgba((seat % PER) / PER, 0));
      grad.addColorStop(1, spectrumRgba((seat % PER) / PER, 0.6));
      g.strokeStyle = grad;
      g.beginPath();
      g.moveTo(o.cx, o.cy);
      g.lineTo(x, y);
      g.stroke();
    }
    for (let ring = 0; ring < RINGS; ring++) {
      for (let i = 0; i < PER; i++) {
        const seat = ring * PER + i;
        const [x, y] = orbitXY(o, ring, i);
        g.beginPath();
        g.arc(x, y, seat === caught ? dot * 1.4 : dot, 0, Math.PI * 2);
        g.fillStyle = seat === caught ? '#ff6b5e' : lit.has(seat) ? spectrumRgba(i / PER) : 'rgba(232, 238, 246, 0.24)';
        g.fill();
        if (R.front.includes(seat) && seat !== caught) {
          g.beginPath();
          g.arc(x, y, dot + 3, 0, Math.PI * 2);
          g.strokeStyle = '#f2b45a';
          g.lineWidth = 1.25;
          g.stroke();
          g.lineWidth = 1;
        }
      }
    }
    const core = o.r0 * 0.55;
    g.beginPath();
    g.arc(o.cx, o.cy, core, 0, Math.PI * 2);
    g.fillStyle = '#0a0c0f';
    g.fill();
    g.strokeStyle = 'rgba(232, 238, 246, 0.4)';
    g.stroke();
    const fs = Math.max(11, Math.min(13, core * 0.2));
    g.font = `${fs}px ${getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace'}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#eef1f5';
    g.fillText('this tab', o.cx, o.cy);
  }, [routes, caught]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [draw]);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setCaught(null);
    setRoutes([]);
    setPrints(null);
    setRewinds(0);
    setChamberText('');
    setMachineText('');
    const lines: Line[] = [];
    let n = 0, checks = 0;
    const publish = () => setLog([...lines, ...(checks ? [{ id: -1, tone: 'plain' as const, text: `${checks} random check${checks > 1 ? 's' : ''} on trusted seats so far, every one agreed.` }] : [])]);
    const say = (tone: Line['tone'], text: string) => {
      lines.push({ id: n++, tone, text });
      publish();
    };
    setLog([]);
    const p = encode(prompt.slice(0, 60) || ' ');
    const tokens = 24;
    await sleep(16);
    floor();
    const reference = await generate(floor(), p, tokens, oneMachine);
    setMachineText(show(reference.tokens));

    const passed = new Set<string>();
    const chamber = new Chamber({
      holders: R.nodes.map((h) => ({ label: h.label, seats: h.seats, holdings: Number(BigInt(h.holdings) / 1_000_000n), liar: liar !== 'none' && h.label === 'Mallow' })),
      probation: 3,
      crossCheck: 0.25,
      patientLiar: liar === 'patient',
      seed: p.reduce((a, b) => (a * 31 + b) >>> 0, 7),
      onEvent: (e: ChamberEvent) => {
        if (e.kind === 'check') {
          const h = chamber.holders.find((x) => x.label === e.holder)!;
          if (e.why === 'random' && e.agree) { checks++; publish(); }
          if (e.why === 'probation' && e.agree && h.checked >= 3 && !passed.has(h.label)) {
            passed.add(h.label);
            say('good', `${e.holder} passed probation: its first 3 answers matched a second holder.`);
          }
        }
        if (e.kind === 'caught') {
          setCaught(e.seat);
          say('bad', `Seat ${e.seat}: two holders disagree. The floor checks that expert's weights against the root and computes it itself. ${e.holder} was wrong: dropped, and never paid again.`);
        }
        if (e.kind === 'rewind') {
          setRewinds((r) => r + 1);
          say('bad', e.from === e.to ? `Token ${e.to} computed again without ${e.holder}.` : `Rewound from token ${e.from} to token ${e.to}, the first one ${e.holder} touched, and computed again without it.`);
        }
      },
    });
    const snapshot = () => setRows(chamber.holders.map((h) => ({ label: h.label, held: h.holdings, seats: h.seats.size, calls: h.calls, checked: h.checked, dropped: h.dropped, liar: h.liar })));
    snapshot();
    const out: number[] = [];
    const res = await chamber.generate(p, tokens, async (t, i) => {
      setRoutes(t.routes);
      setTokenAt(i + 1);
      if (i >= p.length - 1) {
        out.length = i - (p.length - 1);
        out.push(t.next);
        setChamberText(show(out));
      } else {
        out.length = 0;
        setChamberText('');
      }
      snapshot();
      await sleep(i < p.length - 1 ? 28 : 70);
    });
    snapshot();
    setChamberText(show(res.tokens));
    setPrints({ a: fingerprint(reference.traces), b: fingerprint(res.traces) });
    if (liar === 'none') say('good', 'Every answer came from a seated holder. Nothing to drop.');
    setBusy(false);
  };

  const hint = LIARS.find((l) => l.id === liar)!.hint;
  const match = prints && prints.a === prints.b;
  return (
    <section id="live" className={`section ${s.live}`}>
      <div className="wrap">
        <p className="kicker">Rehearsal</p>
        <div className={s.top}>
          <h2 className="display"><Words>Run the chamber</Words><br /><span className="lit"><Words>in this tab.</Words></span></h2>
          <p className="lede">
            The rehearsal&rsquo;s model, its six holders and their exact seats, running in your browser. Every expert answer is computed by the holder the floor picks. A second copy computes the whole model alone. The two have to agree to the last bit.
            {' '}For a real 7B model split across six real machines, <Link className="link" href="/live/">open the live chamber</Link>.
          </p>
        </div>

        <div className={s.grid}>
          <div className={s.stageCol}>
            <canvas ref={cv} className={s.canvas} role="img" aria-label="An 80-seat chamber: 5 rings of 16 seats around this tab." />
            <p className={s.legend}>
              <span><i className={s.dLamp} /> called this token</span>
              <span><i className={s.dFront} /> front bench</span>
              <span><i className={s.dBad} /> caught lying</span>
              <span className="mono num">token <Roll live value={tokenAt} /></span>
            </p>
          </div>

          <div className={s.controls}>
            <label className={s.field}>
              <span>Prompt</span>
              <input value={prompt} maxLength={60} onChange={(e) => setPrompt(e.target.value)} disabled={busy} spellCheck={false} />
            </label>
            <fieldset className={s.liars} disabled={busy}>
              <legend>Seat a liar?</legend>
              <div className={s.seg}>
                {LIARS.map((l) => (
                  <label key={l.id} className={liar === l.id ? s.pick : ''}>
                    <input type="radio" name="liar" value={l.id} checked={liar === l.id} onChange={() => setLiar(l.id)} />
                    {l.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className={s.hint}>{hint}</p>
            <button className="btn btn-primary" onClick={run} disabled={busy}>{busy ? 'The chamber is answering…' : 'Ask the chamber'}</button>

            <div className={s.outs}>
              <div className={s.out}>
                <span className={s.outLabel}>The chamber</span>
                <code className={s.outText}>{chamberText || ' '}</code>
                <span className="mono small">{prints ? <Decode live text={prints.b} /> : '········'}</span>
              </div>
              <div className={s.out}>
                <span className={s.outLabel}>One machine, every expert</span>
                <code className={s.outText}>{machineText || ' '}</code>
                <span className="mono small">{prints ? <Decode live text={prints.a} delay={100} /> : '········'}</span>
              </div>
              {prints && (
                <p className={match ? s.same : s.diff} role="status">
                  {match ? `Identical, bit for bit${rewinds ? `, after ${rewinds} rewind${rewinds > 1 ? 's' : ''}` : ''}.` : 'Different. A lie got through unchecked.'}
                </p>
              )}
              <p className="note">The toy model has random weights, so it talks nonsense by design. The fingerprint covers every logit of every token.</p>
            </div>
          </div>
        </div>

        <div className={s.bottom}>
          <div className="table-scroll">
            <table className="table" data-rows="">
              <thead><tr><th>Holder</th><th className="r">Holds</th><th className="r">Seats</th><th className="r">Calls</th><th className="r">Checked</th><th>Status</th></tr></thead>
              <tbody>
                {(rows.length ? rows : R.nodes.map((h) => ({ label: h.label, held: Number(BigInt(h.holdings) / 1_000_000n), seats: h.seats.length, calls: 0, checked: 0, dropped: null, liar: false }))).map((r) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td className="r mono num">{+((r.held / SUPPLY) * 100).toFixed(3)}%</td>
                    <td className="r mono num"><Roll live value={r.seats} /></td>
                    <td className="r mono num"><Roll live value={r.calls} /></td>
                    <td className="r mono num"><Roll live value={r.checked} /></td>
                    <td className={r.dropped ? s.bad : ''}>{r.dropped ? 'dropped' : r.checked >= 3 ? 'trusted' : r.calls ? 'probation' : 'seated'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ol className={s.log} aria-live="polite">
            {log.length === 0 && <li className={s.plain}>Ask the chamber to see the floor check its seats.</li>}
            {log.map((l) => <li key={l.id} className={s[l.tone]}>{l.text}</li>)}
          </ol>
        </div>
      </div>
    </section>
  );
}
