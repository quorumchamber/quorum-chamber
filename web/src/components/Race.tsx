'use client';

import Link from 'next/link';
import { memo, useEffect, useRef, useState } from 'react';
import { brand } from '@/lib/brand';
import { chat, FLOOR, told, type DoneEv } from '@/lib/floor';
import { ASKED, FIRST, LAST, OLD, PARTS, ahead, oldAt, partsRead, secs } from '@/lib/race';
import { newId } from '@/lib/readEarly';
import { step } from '@/lib/step';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './Race.module.css';

/** idle: nothing yet. warm: the page is read before the start. on: both are running. over: both are done. */
type Phase = 'idle' | 'warm' | 'on' | 'over' | 'error';
type Live = { got: number; said: string; first: number | null; done: DoneEv | null };
const NOTHING: Live = { got: 0, said: '', first: null, done: null };

/** The page, lit as far as it has been read, and moving along with it. */
const Page = memo(function Page({ read }: { read: number }) {
  const box = useRef<HTMLDivElement>(null), text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const b = box.current, t = text.current;
    if (!b || !t) return;
    const last = t.children[read - 1] as HTMLElement | undefined, end = last ? last.offsetTop + last.offsetHeight : 0;
    const line = parseFloat(getComputedStyle(t).lineHeight), up = Math.max(0, Math.min(t.offsetHeight - b.clientHeight, end - b.clientHeight * 0.72));
    t.style.transform = `translateY(${-Math.ceil(up / line) * line}px)`;
  }, [read]);
  return <div className={s.sheet} ref={box}><p ref={text}>{PARTS.map((p, i) => <span key={p.end} data-read={i < read || undefined}>{p.text}</span>)}</p></div>;
});

function Lane({ name, when, clock, stopped, read, said, now }: { name: string; when: string; clock: number; stopped: boolean; read: number; said: string; now?: boolean }) {
  return (
    <section className={s.lane} data-now={now || undefined} aria-label={`${name}, ${when}`}>
      <p className={s.who}><b>{name}</b> {when}</p>
      <p className={s.clock} aria-live="off"><b data-stopped={stopped || undefined}>{secs(clock)}</b><span>{stopped ? 'seconds to its first word' : 'seconds'}</span></p>
      <Page read={read} />
      <p className={s.said}>{said || <i>{read ? `${Math.round((read / PARTS.length) * 100)}% of the page read` : 'Its answer comes here'}</i>}</p>
    </section>
  );
}

const SINCE = [
  { what: 'A page and a question about it', was: '22.5 s', is: '5 s', how: 'Four batches of 64 tokens are out at the seats at once, where one used to wait for the other.' },
  { what: 'The same page, read while you type', was: '22.5 s', is: '0.7 s', how: 'A token only looks back, so the page can be read before the question behind it exists.' },
  { what: 'A short question, a second after you typed it', was: '1.0 s', is: '0.03 s', how: 'The answer is begun while you’re still looking at the button.' },
  { what: 'One person’s answer, tokens a second', was: '11', is: '16', how: 'Neighboring tokens look back together, and the small sums between the seats moved to C.' },
];

/** The live demo runs next to a recording of itself. */
export function Race() {
  const [phase, setPhase] = useState<Phase>('idle'), [t, setT] = useState(0), [live, setLive] = useState<Live>(NOTHING), [head, setHead] = useState(false), [others, setOthers] = useState(0);
  const turn = useRef(0), from = useRef(0), lanes = useRef<HTMLDivElement>(null), ac = useRef<AbortController | null>(null), quiet = useRef(false);
  useEffect(() => {
    quiet.current = new URLSearchParams(window.location.search).has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'race-phone' : 'race');
    return () => { turn.current++; ac.current?.abort(); };
  }, []);

  /** `early`: the page is read first, like it is while somebody types under it. */
  const go = async (early: boolean) => {
    const my = ++turn.current, mine = () => my === turn.current;
    ac.current?.abort();
    const { signal } = (ac.current = new AbortController());
    setHead(early); setLive(NOTHING); setT(0); setPhase(early ? 'warm' : 'on'); setOthers(0);
    if (!quiet.current) step(early ? 'racehead' : 'racego');
    // Both clocks and what comes under them have to be in sight. The page is measured once it has taken its new shape.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const at = lanes.current?.getBoundingClientRect();
      if (at && (at.top < 72 || at.bottom > window.innerHeight - 120)) lanes.current!.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }));
    void fetch(`${FLOOR}/v1/asking`, { cache: 'no-store', signal }).then((r) => r.json()).then((r: { now?: number }) => { if (mine()) setOthers(r.now ?? 0); }).catch(() => {});
    const add = (f: (l: Live) => Live) => { if (mine()) setLive(f); }, since = () => performance.now() - from.current;
    try {
      let id: string | undefined;
      if (early) {
        id = newId();
        await told('early', { id, messages: ASKED.messages, maxTokens: ASKED.maxTokens }, { read: (d: { got: number }) => add((l) => ({ ...l, got: d.got })) }, signal);
        if (!mine()) return;
        setPhase('on');
      }
      from.current = performance.now();
      let failed = false, whole = false;
      await chat({ ...ASKED, ...(id ? { early: id } : { fresh: true }) }, {
        start: (d) => add((l) => ({ ...l, got: Math.max(l.got, d.reused ?? 0) })),
        prefill: (d) => add((l) => ({ ...l, got: l.got + d.tokens })),
        token: (d) => { const at = since(); add((l) => ({ ...l, got: OLD.start.promptTokens, first: l.first ?? at, said: l.said + d.text })); },
        done: (d) => { whole = true; add((l) => ({ ...l, done: d })); },
        error: () => { failed = true; },
      }, signal);
      if (mine() && (failed || !whole)) setPhase('error');
    } catch {
      if (mine()) setPhase('error');
    }
  };

  // The clock of both, until both are done.
  const ran = !!live.done;
  useEffect(() => {
    if (phase !== 'on') return;
    let frame = requestAnimationFrame(function tick() {
      const now = Math.max(0, performance.now() - from.current);
      setT(now);
      if (now >= LAST && ran) return setPhase('over');
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [phase, ran]);

  const old = oldAt(phase === 'over' ? LAST : phase === 'on' || phase === 'error' ? t : 0), { first, done } = live, by = first === null ? 0 : ahead(first);
  const busy = phase === 'on' || phase === 'warm', same = !!done && done.fingerprint === OLD.done.fingerprint;
  const post = done && first !== null && by > 0 && `https://x.com/intent/post?text=${encodeURIComponent(`I raced an AI against itself.\n\nOn December 25, Quorum’s live chamber needed 22.5 seconds to read a page and say its first word. ${head ? 'With the page read while I typed' : 'Just now'} it took ${secs(first)}${same ? ', and the answer is the same to the letter' : ''}. @quorumchamber`)}&url=${encodeURIComponent(`${brand.site}/race/`)}`;

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Race</Words></span> <span className="lit"><Words>the old us.</Words></span></h1>
            <div>
              <p className="lede">On December 25 our live chamber needed 22.5 seconds to read a page of A Christmas Carol and start answering. Press the button and that recording runs again. Next to it the live chamber gets the same page, right now, for you.</p>
              <button type="button" className={`btn ${phase === 'over' || phase === 'error' ? 'btn-ghost' : 'btn-primary'}`} onClick={() => void go(false)} disabled={busy}>{phase === 'warm' ? 'Reading the page' : busy ? 'Racing' : phase === 'over' || phase === 'error' ? 'Race again' : 'Start the race'}</button>
            </div>
          </header>

          <div className={s.lanes} ref={lanes}>
            <Lane name="December 25" when="recorded" clock={old.clock} stopped={old.clock >= FIRST} read={partsRead(old.got)} said={old.said} />
            <Lane now name="Right now" when={head ? 'live, with a head start' : 'live'} clock={first ?? (phase === 'on' || phase === 'error' ? t : 0)} stopped={first !== null} read={partsRead(live.got)} said={live.said} />
          </div>

          <div className={s.after} role="status">
            {phase === 'warm' && <p className={s.wait}>The live side reads the page first, the way it does while you type under it. Then both start.</p>}
            {phase === 'error' && <p className={s.wait}>The live chamber didn’t answer this time. Give it a minute and race again.</p>}
            {first !== null && phase !== 'error' && (
              <>
                <div>
                  <h2>{by > 0 ? `${by.toFixed(1)} seconds sooner.` : 'The old one won this time.'}</h2>
                  <p>
                    {phase === 'over' ? (same ? `And both wrote the same ${OLD.done.tokens} tokens, letter for letter. The fingerprint on both sides is ${OLD.done.fingerprint.slice(0, 8)}.` : 'Both answers are above.') : done ? (same ? 'It’s through, and it wrote exactly what the old one is about to write.' : 'It’s through. The old one isn’t.') : 'The old one is still reading.'}
                    {others > 2 && ` ${others - 1} other people were asking at the same time.`}
                  </p>
                  {phase === 'on' && done && <button type="button" className="link" onClick={() => { from.current = performance.now() - LAST; }}>Skip to the end</button>}
                </div>
                {phase === 'over' && (
                  <div>
                    <p>{head ? 'Paste a page of your own into the chamber and it starts reading at once. By the time you’ve thought of a question, it’s waiting for you.' : 'That was from a standing start. Paste a page into the chamber and it’s read while you’re still typing your question. Give it that head start here.'}</p>
                    <p className={s.go}>
                      {head ? <Link href="/live/" className="btn btn-primary">Paste my own page</Link> : <button type="button" className="btn btn-primary" onClick={() => void go(true)}>Race with a head start</button>}
                      {post && <a className="btn btn-ghost" href={post} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post it</a>}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          <section className={s.since} aria-labelledby="since">
            <h2 id="since">What got quicker</h2>
            <ul>
              {SINCE.map((x) => (
                <li key={x.what}>
                  <h3>{x.what}</h3>
                  <p className={s.jump}><span>{x.was} to</span> <b>{x.is}</b></p>
                  <p>{x.how}</p>
                </li>
              ))}
            </ul>
          </section>

          <p className={s.note}>Both clocks run from the press to the first word, with the internet in between. The model is OLMoE, an open 7B model cut into 1,024 seats on six computers we rent, and it got no smaller and no simpler for this. GLM-5.2 is the one we’re building toward. It takes a million tokens in one go, and somebody has to read them. <Link href="/sit/" className="link">Take a seat</Link> and your browser works out part of the next answer.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
