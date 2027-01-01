'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { brand } from '@/lib/brand';
import { LONG, MOST, crewOf, held, listed, slices, tidy, written, type One } from '@/lib/crew';
import { GLM_52, LING, MEMORY, percent } from '@/lib/fits';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { OneLing, type Place } from './OneLing';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Together.module.css';

const n = (x: number) => x.toLocaleString('en-US');
const tint = (i: number, of: number, a = 1) => spectrumRgba(of < 2 ? 0.5 : (i % 2 ? i + of : i) / (2 * of - 1), a);

/** A model's experts as a wheel, a ring for every layer that has them, with every computer's share as a slice of it. */
function Wheel({ crew, m, ran }: { crew: One[]; m: typeof LING; ran: Place[] }) {
  const ref = useRef<HTMLCanvasElement>(null), shown = useRef(0);
  useEffect(() => {
    const el = ref.current!, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches, parts = slices(crew, m), end = parts.at(-1)?.to ?? 0;
    let frame = 0;
    const draw = (upTo: number) => {
      const size = Math.round(el.clientWidth * Math.min(2, devicePixelRatio)), g = el.getContext('2d')!;
      if (el.width !== size) el.width = el.height = size;
      g.clearRect(0, 0, size, size);
      const r0 = size * 0.17, r1 = size * 0.495, gap = (r1 - r0) / (m.rows - 1);
      for (let e = 0, who = 0; e < m.per; e++) {
        const a = -Math.PI / 2 + (Math.PI * 2 * (e + 0.5)) / m.per, x = Math.cos(a), y = Math.sin(a);
        for (let l = 0; l < m.rows; l++) {
          const seat = e * m.rows + l;
          while (who < parts.length && seat >= parts[who].to) who++;
          const on = seat < upTo && who < parts.length, r = r0 + gap * l, d = Math.min(gap * 0.4, ((Math.PI * r) / m.per) * 0.8) * (on ? 1.12 : 0.82);
          g.fillStyle = on ? tint(who, parts.length) : 'rgba(154, 170, 200, 0.34)';
          g.beginPath(); g.arc(size / 2 + r * x, size / 2 + r * y, d, 0, 7); g.fill();
        }
      }
      for (const { row, expert } of ran) {
        const a = -Math.PI / 2 + (Math.PI * 2 * (expert + 0.5)) / m.per, r = r0 + gap * row, x = size / 2 + r * Math.cos(a), y = size / 2 + r * Math.sin(a);
        g.fillStyle = '#05070d'; g.beginPath(); g.arc(x, y, size * 0.0125, 0, 7); g.fill();
        g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, size * 0.0082, 0, 7); g.fill();
      }
    };
    const from = shown.current, began = performance.now();
    const move = (now: number) => {
      const t = calm || from === end ? 1 : Math.min(1, (now - began) / 620);
      shown.current = Math.round(from + (end - from) * (1 - (1 - t) ** 3));
      draw(shown.current);
      if (t < 1) frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
    const watch = new ResizeObserver(() => draw(shown.current));
    watch.observe(el);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [crew, m, ran]);
  const { seats } = held(crew, 16, m);
  return <canvas ref={ref} role="img" aria-label={`A wheel of ${n(m.seats)} dots, one for each expert of ${m.name}. ${n(seats)} of them are lit, a slice for every computer.`} />;
}

/** `of`: the model a group adds itself up for. */
export function Together({ of = 'glm', children }: { of?: 'glm' | 'ling'; children?: ReactNode }) {
  const ling = of === 'ling', m = ling ? LING : GLM_52, other = ling ? GLM_52 : LING;
  const mb = Number((m.expertBytes / 1e6).toPrecision(2));
  const [crew, setCrew] = useState<One[]>([]), [name, setName] = useState(''), [before, setBefore] = useState(0), [copied, setCopied] = useState(false), [ran, setRan] = useState<Place[]>([]);
  const all = held(crew, 16, m), link = `${brand.site}${m.path}#${written(crew)}`, full = crew.length >= MOST, mine = crew.length > before;

  useEffect(() => {
    const read = () => { if (window.location.hash === '#one') return; const c = crewOf(window.location.hash, MEMORY); setCrew(c); setBefore(c.length); if (c.length) step('invited'); };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);

  const keep = (next: One[]) => { setCrew(next); setCopied(false); history.replaceState(null, '', next.length ? `#${written(next)}` : window.location.pathname); };
  const add = (gb: number) => { if (full) return; keep([...crew, { gb, name: name.trim() }]); setName(''); step('added'); };
  const drop = (i: number) => { if (i < before) setBefore(before - 1); keep(crew.filter((_, k) => k !== i)); };
  const copy = () => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('passed'); }, () => {});

  const says = all.whole
    ? `Our computers could hold all of ${m.name}.\n\n${crew.length === 1 ? 'One' : crew.length} of them, ${n(all.gb)} GB of memory, and a model that normally lives in a data center. How far does your group chat get?`
    : `Our group chat could hold ${percent(all.share)} of ${m.name}.\n\n${crew.length === 1 ? 'One computer' : `${crew.length} computers`} so far, ${n(all.gb)} GB of memory. Add yours and pass it on.`;

  return (
    <>
      <Came to={ling ? 'ling' : 'together'} />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <div className={s.top}>
            <div className={s.left}>
              <h1 className="display" data-r=""><Words>{ling ? 'Could your group chat hold' : 'How much AI is in'}</Words><br /><span className="lit"><Words>{ling ? 'Ling-3.3-flash?' : 'your group chat?'}</Words></span></h1>
              <p className="lede">{before ? `${listed(crew.slice(0, before))} in already. Add your computer, then send the link back so the next one can.` : ling ? `It came out for Christmas, it’s free to download, and its makers’ guide asks for eight data center GPUs. It also comes apart into ${n(m.seats)} experts of ${mb} MB each. Add your computer, then send the link to the group.` : `${m.name} is free to download and takes about 404 GB of memory. Almost nobody has that. A group chat might. Add your computer, then send the link to the group.`}</p>
              <p className={s.other}>{ling ? 'Or see how much of ' : 'New this week: see how much of '}<a className="link" href={`${other.path}${crew.length ? `#${written(crew)}` : ''}`}>{other.name}</a> {ling ? <>it would hold, or <button type="button" className={`link ${s.jump}`} onClick={() => document.getElementById('one')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>run one expert right now</button>.</> : 'your group could hold.'}</p>
              <div className={s.add}>
                <label htmlFor="crew-name">Whose computer? <span>You can leave this empty</span></label>
                <input id="crew-name" value={name} onChange={(e) => setName(tidy(e.target.value))} maxLength={LONG * 2} autoComplete="off" placeholder="A first name or a nickname" />
                <fieldset disabled={full}>
                  <legend>{full ? `That’s ${MOST} computers, as many as one link holds` : 'Pick its memory to add it'}</legend>
                  <div>{MEMORY.map((gb) => <button key={gb} type="button" onClick={() => add(gb)}><span className="num">{gb}</span> GB</button>)}</div>
                </fieldset>
              </div>
              {crew.length > 0 && (
                <ul className={s.crew} aria-label="Computers so far">
                  {crew.map((c, i) => (
                    <li key={`${i}-${c.gb}-${c.name}`}><i style={{ background: tint(i, crew.length) }} /><span>{c.name || `Computer ${i + 1}`}</span><b className="num">{c.gb} GB</b>
                      <button type="button" onClick={() => drop(i)} aria-label={`Take out ${c.name || `computer ${i + 1}`}`}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className={s.right}>
              <div className={s.wheel}>
                <Wheel crew={crew} m={m} ran={ran} />
                <p aria-hidden="true"><b className="num" data-full={all.whole || undefined}><Roll value={all.share && !all.whole ? percent(Math.min(0.99, all.share)) : all.whole ? '100%' : '0%'} /></b><small>of {m.name}</small></p>
              </div>
              <div className={s.sum} aria-live="polite">
                {!crew.length ? <p>All {n(m.seats)} experts of {m.name}, waiting for a home.</p>
                  : all.whole ? <p><b>That’s all of it.</b> {crew.length === 1 ? 'One computer' : `${crew.length} computers`} with {n(all.gb)}&nbsp;GB could hold {m.name} together.</p>
                  : <p>{n(all.seats)} experts on {crew.length === 1 ? 'one computer' : `${crew.length} computers`}. {all.more === 1 ? 'One more with 16 GB finishes it.' : `${n(all.more)} more with 16 GB would finish it.`}</p>}
                {crew.length > 0 && (
                  <div className={s.acts}>
                    <button type="button" className={`btn ${mine ? 'btn-primary' : 'btn-ghost'}`} onClick={copy}>{copied ? 'Copied. Send it to them' : 'Copy the link for the group'}</button>
                    <a className="btn btn-ghost" href={`https://x.com/intent/post?text=${encodeURIComponent(says)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post it</a>
                  </div>
                )}
              </div>
            </div>
          </div>
          {ling && <OneLing ran={ran} onRan={(p) => setRan((all) => [...all.filter((q) => q.row !== p.row || q.expert !== p.expert), p])} />}
          <p className={s.how}>If all of that memory were free, with the model packed to 4 bits: {n(m.seats)} experts of about {mb} MB, and {ling ? 'about ' : ''}{m.floorGB} GB that every word goes through. {ling && 'We worked that out from the shapes its makers published, and haven’t packed the whole of it ourselves. '}The names and sizes live in the link itself and are never sent to us. {ling ? `${m.name} doesn’t run on Quorum today.` : `${m.name}’s seats are open to claim on Solana, and it doesn’t answer live yet.`} A smaller open model already runs split up this way: <Link className="link" href="/live/">ask it something</Link>, or <Link className="link" href="/room/">bring the group chat into it</Link>.{!ling && <> In a terminal, <code>curl https://quorumchamber.com/fits/16</code> draws the same thing for 16 GB.</>}</p>
          {children}
        </div>
      </main>
      <Footer />
    </>
  );
}
