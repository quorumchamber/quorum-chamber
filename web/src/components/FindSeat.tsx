'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { GLM } from '@/lib/glm';
import { fingerprintOf } from '@/lib/glmSeats';
import { reducedMotion } from '@/lib/seen';
import { step } from '@/lib/step';
import { Roll } from './Roll';
import { SeatFace } from './SeatFace';
import { Words } from './Words';
import s from './FindSeat.module.css';

/** The seat that is there first, and how long each one stays while nobody has picked. */
const FIRST = 7231, TURN = 2200;
const n = (v: number) => v.toLocaleString('en-US'), layerOf = (seat: number) => GLM.dense + Math.floor(seat / GLM.experts);

/** The front page's way into the map: a number, and the seat of GLM-5.2 it belongs to. */
export function FindSeat() {
  const box = useRef<HTMLElement>(null), [seat, setSeat] = useState(FIRST), [typed, setTyped] = useState(''), [mine, setMine] = useState(false), [face, setFace] = useState<{ seat: number; print: string } | null>(null);
  const over = typed !== '' && Number(typed) >= GLM.seats;

  // The seats of one layer take turns until somebody types a number. They come in one small file.
  useEffect(() => {
    if (mine) return;
    let near = false;
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; if (near) void fingerprintOf(FIRST).then((print) => setFace((f) => f ?? { seat: FIRST, print }), () => {}); }, { rootMargin: '300px' });
    if (box.current) io.observe(box.current);
    const t = setInterval(() => { if (near && !document.hidden && !reducedMotion()) setSeat((v) => FIRST - (FIRST % GLM.experts) + ((v + 37) % GLM.experts)); }, TURN);
    return () => { io.disconnect(); clearInterval(t); };
  }, [mine]);
  useEffect(() => {
    if (!mine && seat === FIRST) return;
    let gone = false;
    fingerprintOf(seat).then((print) => { if (!gone) setFace({ seat, print }); }, () => { if (!gone) setFace(null); });
    return () => { gone = true; };
  }, [seat, mine]);

  const pick = (id: number) => { step('homeface'); setMine(true); setSeat(id); };
  const type = (v: string) => {
    const d = v.replace(/[^0-9]/g, '').slice(0, 5);
    setTyped(d);
    if (d !== '' && Number(d) < GLM.seats) pick(Number(d));
  };
  const any = () => { const id = Math.floor(Math.random() * GLM.seats); setTyped(String(id)); pick(id); };

  return (
    <section ref={box} id="find" className={`section ${s.find}`} aria-label="Find your seat in GLM-5.2">
      <div className={`wrap ${s.two}`}>
        <div>
          <h2 className="display"><span><Words>Which seat of GLM-5.2</Words></span> <span className="lit"><Words>is yours?</Words></span></h2>
          <p className="lede">Too big for one laptop, so it&rsquo;s cut into {n(GLM.seats)} seats. Each has its own face, drawn from the fingerprint of its weights. Try your birthday.</p>
          <div className={s.form}>
            <label htmlFor="find-seat" className="sr-only">A number from 0 to {n(GLM.seats - 1)}</label>
            <input id="find-seat" inputMode="numeric" autoComplete="off" placeholder="0704" value={typed} aria-describedby="find-says" onChange={(e) => type(e.target.value)} />
            <button type="button" className="btn btn-ghost" onClick={any}>Surprise me</button>
          </div>
          <p id="find-says" className={s.says} role="status">{over ? `The last seat is ${n(GLM.seats - 1)}. Try a smaller number.` : mine ? 'A pick here reserves nothing. A seat is held by claiming it on Solana.' : `Any number up to ${n(GLM.seats - 1)}`}</p>
        </div>
        <figure className={s.card}>
          <SeatFace className={s.face} print={face?.print ?? null} label={`The fingerprint of seat ${n(seat)}, a lit place for every bit that is 1.`} />
          <figcaption>
            <b>Seat <Roll live value={n(seat)} /></b>
            <span>Layer {layerOf(seat)}, expert {seat % GLM.experts}</span>
            <Link href={`/atlas/#${seat}`} className="btn btn-primary">See it on the map</Link>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
