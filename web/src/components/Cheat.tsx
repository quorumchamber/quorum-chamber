'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { did, drawCheat, said, type Cheated } from '@/lib/cheat-picture';
import type { Ask, Judged, Lie, Lied, Tell } from '@/lib/cheat.worker';
import { step } from '@/lib/step';
import { HIDDEN, INTER } from '@/lib/trial';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Cheat.module.css';

/** The answer's 6,144 numbers as a picture, a square each: this many to a row, fewer on a phone. */
const WIDE = 128, NARROW = 96, CELL = 10;
const WEIGHTS = 3 * HIDDEN * INTER, ROWS = 2 * INTER + HIDDEN, MOST = 1_400_000;
const LIES: { is: Lie; name: string; how: string }[] = [
  { is: 'bits', name: 'Use smaller weights', how: '2 bits each instead of 4, for half the memory' },
  { is: 'weight', name: 'Change one weight', how: 'One of 37,748,736, by a single step' },
  { is: 'round', name: 'Skip the rounding', how: 'Cut the decimals off halfway through' },
  { is: 'nudge', name: 'Nudge one number', how: 'The last digit of one of the 6,144 you send' },
  { is: 'forge', name: 'Forge the proof', how: 'Show the program a weight you made up' },
];
const n = (v: number) => v.toLocaleString('en-US'), some = (most: number) => Math.floor(Math.random() * most);

function draw(c: HTMLCanvasElement, of: Float32Array, honest: Float32Array | null, across: number) {
  const g = c.getContext('2d')!, top = of.reduce((m, v) => Math.max(m, Math.abs(v)), 0), bits = new Int32Array(of.buffer), right = honest && new Int32Array(honest.buffer);
  g.clearRect(0, 0, c.width, c.height);
  of.forEach((v, i) => {
    const wrong = right && right[i] !== bits[i];
    g.globalAlpha = wrong ? 1 : (right ? 0.34 : 1) * (0.12 + 0.88 * Math.min(1, (Math.abs(v) / top) * 1.7));
    g.fillStyle = wrong ? '#ff6b5e' : v < 0 ? '#8f7bff' : '#35bdf0';
    g.fillRect((i % across) * CELL, Math.floor(i / across) * CELL, CELL - 2, CELL - 2);
  });
}
function Answer({ of, honest = null, across, label, onPick }: { of: Float32Array | null; honest?: Float32Array | null; across: number; label: string; onPick?: (i: number) => void }) {
  const at = useRef<HTMLCanvasElement>(null), down = HIDDEN / across;
  useEffect(() => { if (of && at.current) draw(at.current, of, honest, across); }, [of, honest, across]);
  const pick = (e: MouseEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect(), x = Math.floor(((e.clientX - b.left) / b.width) * across), y = Math.floor(((e.clientY - b.top) / b.height) * down);
    if (x >= 0 && x < across && y >= 0 && y < down) onPick?.(y * across + x);
  };
  return <canvas ref={at} width={across * CELL} height={down * CELL} style={{ aspectRatio: `${across} / ${down}` }} role="img" aria-label={label} data-pick={onPick ? '' : undefined} onClick={onPick && pick} />;
}

/** Where the two parted, as the program had to work it out again. */
function found({ where, weight }: Lied): string {
  if (!where) return weight ? 'That weight met a zero, so your answer is right to the last byte. Try another one.' : 'Your answer is right to the last byte.';
  const at = n(where.step === 2 ? where.at : where.at + 1);
  if (where.step === 1) return `You two part halfway through the call, at number ${at} of ${n(INTER)}. The program worked that one number out again from two rows of the model’s weights.`;
  if (where.step === 2) return where.at ? `You two part where the halfway numbers get rounded, at number ${at} of ${n(INTER)}. The program rounded that one again.` : 'You two part where the halfway numbers get their scale. The program worked the scale out again.';
  return `You two part at the very end, at number ${at} of ${n(HIDDEN)}. The program worked that one number out again from one row of the model’s weights.`;
}

/** The reader's answer with what was wrong in it, to save or to post. */
function Caught({ told }: { told: Cheated }) {
  const draw = useCallback((c: HTMLCanvasElement, face: string) => drawCheat(c, told, face), [told]), [first, second] = said(told);
  return (
    <Picture id="picture" className={`panel ${s.picture}`} draw={draw} name="quorum-caught.png" url="https://quorumchamber.com/cheat/" title="Show how you got caught" note="The program ran in your browser, on test weights."
      label={`${first} ${second} ${did(told)}`} text={`${first} ${second}\n\n${did(told)}\n\nCan you get one past it? @quorumchamber`}>
      Every square is a number you handed in{told.differ ? ', and the red ones were wrong' : '. They were all right, and it noticed anyway'}. {told.tries < 5 && 'Try another way and the picture keeps score.'}
    </Picture>
  );
}

export function Cheat() {
  const [honest, setHonest] = useState<Float32Array | null>(null), [lie, setLie] = useState<Lie>('weight'), [lied, setLied] = useState<Lied | null>(null), [got, setGot] = useState<Judged | null>(null), [units, setUnits] = useState(0);
  const [busy, setBusy] = useState(false), [across, setAcross] = useState(WIDE), [broke, setBroke] = useState(false), [tries, setTries] = useState({ all: 0, caught: 0 });
  const w = useRef<Worker | null>(null), test = useRef(false);
  const tell = useCallback((m: Ask) => w.current?.postMessage(m), []);

  useEffect(() => {
    test.current = new URLSearchParams(window.location.search).has('test');
    if (matchMedia('(max-width: 639px)').matches) setAcross(NARROW);
    if (!test.current) step(matchMedia('(pointer: coarse)').matches ? 'cheat-phone' : 'cheat');
    const worker = new Worker(new URL('../lib/cheat.worker.ts', import.meta.url), { type: 'module' });
    w.current = worker;
    worker.onerror = () => setBroke(true);
    worker.onmessage = ({ data }: MessageEvent<Tell>) => {
      if (data.at === 'ready') { setHonest(data.honest); tell({ do: 'lie', lie: 'weight', at: some(WEIGHTS) }); }
      else if (data.at === 'lied') setLied(data);
      else { setGot(data); if (data.at === 'judged') setTries((t) => ({ all: t.all + 1, caught: t.caught + (data.caught ? 1 : 0) })); }
    };
    tell({ do: 'load' });
    return () => worker.terminate();
  }, [tell]);

  const choose = (to: Lie, at = some(to === 'nudge' ? HIDDEN : WEIGHTS)) => { setLie(to); setGot(null); setBusy(false); setUnits(0); tell({ do: 'lie', lie: to, at }); };
  const hand = () => {
    if (!test.current) step('cheated');
    setBusy(true);
    // The program isn't told which of the two is the reader.
    tell({ do: 'judge', first: Math.random() < 0.5 });
  };

  // What it used counts up, then the verdict.
  const used = got?.at === 'judged' ? got.units : 0;
  useEffect(() => {
    if (!got) return;
    if (!used || matchMedia('(prefers-reduced-motion: reduce)').matches) { setUnits(used); setBusy(false); return; }
    const from = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - from) / 1100);
      setUnits(Math.round(used * t));
      if (t < 1) frame = requestAnimationFrame(tick); else setBusy(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [got, used]);

  const over = !!got && !busy, caught = got?.at === 'judged' && got.caught, differ = lied?.differ ?? 0, next = LIES[(LIES.findIndex((l) => l.is === lie) + 1) % LIES.length];
  const told = useMemo<Cheated | null>(() => (over && caught && lied?.where && honest && got?.at === 'judged' ? { lie, weight: lied.weight, mine: lied.out, honest, differ, units: got.units, tries: tries.all, caught: tries.caught } : null), [over, caught, lied, honest, differ, got, lie, tries]);
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Try to cheat</Words></span> <span className="lit"><Words>a Solana program.</Words></span></h1>
            <p className="lede">GLM-5.2 is an open AI with 744 billion parameters, too big for one computer. Spread it over many and any of them could lie. So pick a way to cheat on one piece of its work, and see if the program finds out.</p>
          </header>

          <div className={s.lies} role="radiogroup" aria-label="How to cheat">
            {LIES.map((l) => <button key={l.is} type="button" role="radio" aria-checked={lie === l.is} disabled={!honest} onClick={() => choose(l.is)}><b>{l.name}</b><span>{l.how}</span></button>)}
          </div>

          <section className={s.two} aria-label="The two answers">
            <figure>
              <Answer of={honest} across={across} label="The honest computer’s 6,144 numbers, a square each." />
              <figcaption><b>An honest computer</b><span>Its answer to one call: 6,144 numbers</span></figcaption>
            </figure>
            <figure>
              <Answer of={lied?.out ?? null} honest={over ? honest : null} across={across} label={`Your 6,144 numbers. ${n(differ)} of them are different.`} onPick={honest ? (i) => choose('nudge', i) : undefined} />
              <figcaption><b>You</b><span>{lied?.weight && `Weight ${n(lied.weight.at + 1)} changed from ${lied.weight.from} to ${lied.weight.to}. `}{lied ? (differ ? `${n(differ)} of 6,144 numbers ${differ === 1 ? 'is' : 'are'} off` : 'Not one number is off') : 'Making a test expert'}</span></figcaption>
            </figure>
          </section>

          <section className={s.judge} aria-label="The verdict">
            <div>
              <button type="button" className={`btn ${over ? 'btn-ghost' : 'btn-primary'}`} disabled={!lied || busy || broke} onClick={() => (over ? choose(next.is) : hand())}>{busy ? 'The program is looking' : over ? `Now ${next.name.toLowerCase()}` : 'Hand in both answers'}</button>
              <p className={s.units}><b>{n(units)}</b> <span>compute units, of the {n(MOST)} one transaction may use</span></p>
              <div className={s.meter} aria-hidden="true"><i style={{ width: `${(units / MOST) * 100}%` }} /></div>
            </div>
            <div role="status" className={s.said}>
              {broke && <p>This browser couldn’t run it. A current Chrome, Edge, Firefox or Safari can.</p>}
              {over && lied && (
                <>
                  <h2 data-caught={caught || undefined}>{got.at === 'same' ? 'Nothing to catch.' : !caught ? 'You got away with it.' : got.refused ? 'Refused, then caught.' : 'Caught.'}</h2>
                  {got.at === 'judged' && got.refused && <p>The program checks every weight it’s shown against the model’s fingerprint, and yours isn’t in there. Then somebody showed it the real one.</p>}
                  <p>{found(lied)}{lied.where && !differ && ' Your answer came out right anyway, and it still noticed the weight.'}</p>
                  {tries.all > 1 && <p className={s.score}>{tries.caught === tries.all ? `That’s ${n(tries.all)} tries, and it caught all of them.` : `It caught ${n(tries.caught)} of your ${n(tries.all)} tries.`}</p>}
                </>
              )}
              {!over && !broke && <p>{busy ? 'It isn’t told which answer is yours.' : 'You can also click any of your numbers to change its last digit.'}</p>}
            </div>
          </section>

          {told && <Caught told={told} />}

          <section className={s.how} aria-labelledby="how">
            <h2 id="how">One row settles it</h2>
            <ol>
              <li><h3>Both sign their work</h3><p>Three fingerprints each: the numbers halfway through, the same numbers rounded, and the answer.</p></li>
              <li><h3>The first difference says where</h3><p>If the halfway numbers match, the trouble came later. A few steps down the fingerprints and it’s a single number.</p></li>
              <li><h3>The program does that number over</h3><p>A call multiplies {n(ROWS)} rows of weights. The program needs one or two of them, each checked against the fingerprint of the whole model.</p></li>
            </ol>
            <p className={s.go}><Link href="/sit/" className="btn btn-primary">Take a seat in the live model</Link></p>
          </section>

          <p className={s.note}>Your browser runs the same program file we ran on our own test chain, on a small copy of Solana’s virtual machine, and it counts the same compute units there and here. The weights are made up, in the exact shape of a GLM-5.2 expert at 4 bits. The program isn’t on Solana’s main network, and no seat depends on it yet. Today, when two computers disagree, our own server works the piece out itself and drops the one that was wrong.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
