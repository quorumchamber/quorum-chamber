'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import measured from '@/data/which.json';
import { doorTo } from '@/lib/doors';
import { chat, getHolders, takenBy } from '@/lib/floor';
import { drawWhich, type Mine } from '@/lib/picture';
import type { Dot } from '@/lib/ring';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { getSubjects, slug, spoken } from '@/lib/subjects';
import { EXPERTS, LAYERS, MOST, SEATS, friendOf, pick, question, seatsOf, together, unpack, whole } from '@/lib/which';
import { AtlasRing } from './AtlasRing';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Which.module.css';

type State = { at: 'idle' } | { at: 'line'; position: number } | { at: 'read' } | { at: 'done' } | { at: 'error'; why: string };

const TRY = ['I’m a dentist', 'I trade at 3am', 'I bake bread at dawn'];
const usual = unpack(measured.usual), n = (v: number) => v.toLocaleString('en-US');
const often = (p: number) => (p < 0.01 ? 'under 1%' : `${Math.round(p * 100)}%`);

export function Which() {
  const [draft, setDraft] = useState(''), [st, setSt] = useState<State>({ at: 'idle' }), [said, setSaid] = useState(''), [calls, setCalls] = useState<number[]>(() => new Array(SEATS).fill(0)), [mine, setMine] = useState<Mine | null>(null), [held, setHeld] = useState(false), [friend, setFriend] = useState<number | null>(null), [copied, setCopied] = useState(false);
  const abort = useRef<AbortController | null>(null), box = useRef<HTMLInputElement>(null), result = useRef<HTMLDivElement>(null);
  const busy = st.at === 'line' || st.at === 'read';

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const f = friendOf(window.location.search);
    if (f !== null) { setFriend(f); step('friend'); }
  }, []);

  const find = async (text: string) => {
    const line = text.trim().replace(/\s+/g, ' ').slice(0, MOST);
    if (!line || busy) return;
    const ac = new AbortController(), words: number[][] = [], heat = new Array<number>(SEATS).fill(0);
    let answer = '', broke = '';
    abort.current = ac;
    setDraft(line); setMine(null); setSaid(''); setHeld(false); setCopied(false); setCalls(heat.slice()); setSt({ at: 'line', position: 0 });
    step('ask');
    try {
      await chat({ messages: question(line), maxTokens: 60, temperature: 0 }, {
        queue: (d) => setSt({ at: 'line', position: d.position }),
        start: () => setSt({ at: 'read' }),
        token: (d) => {
          const seats = seatsOf(d.e);
          words.push(seats);
          for (const x of seats) heat[x]++;
          answer += d.text;
          setSaid(answer.trim());
          setCalls(heat.slice());
        },
        error: (d) => { broke = d.message; },
      }, ac.signal);
      const yours = broke ? null : pick(words, usual);
      if (!yours) return setSt({ at: 'error', why: broke || 'The model had nothing to say to that. Try a longer line.' });
      const is = await getSubjects().catch(() => null), fav = is?.favorite(yours.seat) ?? null;
      setSaid(whole(answer));
      setMine({ ...yours, line, said: whole(answer), calls: heat, usual: often(yours.usual), subject: is && fav !== null ? is.names[fav] : null });
      setSt({ at: 'done' });
      step('found');
      getHolders('', ac.signal).then((h) => setHeld(!!h && takenBy(h).has(yours.seat))).catch(() => {});
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setSt({ at: 'error', why: (e as Error).message.startsWith('the ') ? `Not this time: ${(e as Error).message}.` : 'The live model can’t be reached right now. Try again in a minute.' });
    }
  };

  // On a phone the answer comes up below the keyboard, so the page goes to it.
  useEffect(() => {
    if (st.at === 'read' || st.at === 'done') { box.current?.blur(); if (window.innerWidth < 900) result.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  }, [st.at]);

  const dot = useMemo<Dot>(() => {
    const max = Math.max(1, ...calls), some = calls.some((v) => v > 0);
    return (id, room) => {
      const size = Math.sqrt(calls[id] / max), t = (id % EXPERTS) / (EXPERTS - 1);
      if (id === friend && id !== mine?.seat) return { r: room * (some ? 0.95 : 1.35), color: some ? spectrumRgba(t, 1) : '#ffffff' };
      if (!some) return { r: room * 0.42, color: spectrumRgba(t, 0.5) };
      if (mine) return id === mine.seat ? { r: room * 1.35, color: '#ffffff' } : { r: 1 + (room - 1) * size * 0.8, color: `rgba(146, 164, 190, ${0.2 + 0.35 * size})` };
      return calls[id] ? { r: 1.4 + (room - 1.4) * size, color: spectrumRgba(t, 0.42 + 0.58 * size) } : { r: 1, color: 'rgba(146, 164, 190, 0.35)' };
    };
  }, [calls, mine, friend]);
  const draw = useCallback((c: HTMLCanvasElement, face: string) => { if (mine) drawWhich(c, mine, face); }, [mine]);
  const link = mine ? doorTo('which', mine.seat) : '';
  const copy = () => void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {});
  const again = () => { setDraft(''); setMine(null); setSaid(''); setCalls(new Array(SEATS).fill(0)); setSt({ at: 'idle' }); box.current?.focus(); };

  return (
    <>
      <Came to="which" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <div className={s.top}>
            <div className={s.left}>
              <h1 className="display" data-r=""><Words>Which seat</Words><br /><span className="lit"><Words>are you?</Words></span></h1>
              <p className="lede">An open AI is made of 1,024 small experts, and every word it writes calls a few of them. {friend === null ? 'Write one line about yourself and see which one it calls for you.' : `Your friend’s line called seat ${n(friend)}. Write one about yourself and see if you two match.`}</p>
              <form className={s.form} onSubmit={(e) => { e.preventDefault(); void find(draft); }}>
                <div className={s.bar}>
                  <input ref={box} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="One line about yourself" aria-label="One line about yourself" aria-describedby="which-note" maxLength={MOST} autoComplete="off" enterKeyHint="go" />
                  <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>Find my seat</button>
                </div>
                {!mine && <div className={s.tries} role="group" aria-label="Or try one of these">
                  {TRY.map((x) => <button key={x} type="button" disabled={busy} onClick={() => void find(x)}>{x}</button>)}
                </div>}
                <p id="which-note" className={s.note}>OLMoE 7B, a smaller open model, reads it live. Leave out anything private. <Link className="link" href="/agents/">Claude or Codex can ask it too</Link>.</p>
              </form>
              <div ref={result} className={s.result} aria-live="polite">
                {st.at === 'line' && <p className={s.wait}>{st.position > 0 ? `${n(st.position)} in line before you.` : 'Your line is on its way to the model.'}</p>}
                {st.at === 'read' && !said && <p className={s.wait}>Reading your line.</p>}
                {st.at === 'error' && <p className={s.wait} role="alert">{st.why}</p>}
                {mine && <h2>You’re seat {n(mine.seat)}.</h2>}
                {said && st.at !== 'error' && <blockquote className={s.said}>{said}</blockquote>}
                {mine && (
                  <>
                    <p>That answer is {mine.of} tokens long, and the model called seat {n(mine.seat)} for {mine.words} of them. In its answers to other lines it calls that seat for {mine.usual}.{mine.subject && <> Of twelve subjects we tried, it works most on <Link className="link" href={`/atlas/#live/${slug(mine.subject)}`}>{spoken(mine.subject)}</Link>.</>}</p>
                    {friend !== null && <p className={s.both}>{together(friend, mine, mine.calls)}</p>}
                    <div className={s.acts}>
                      {held
                        ? <Link href={mine.subject ? `/seat/?subject=${slug(mine.subject)}#claim` : '/seat/#claim'} className="btn btn-primary">It has a holder. Take one like it</Link>
                        : <Link href={`/seat/?seat=${mine.seat}#claim`} className="btn btn-primary">Take seat {n(mine.seat)}</Link>}
                      <Link href="/sit/" className="btn btn-ghost">Try one, no wallet</Link>
                      <button type="button" className="btn btn-ghost" onClick={again}>Try another line</button>
                    </div>
                  </>
                )}
              </div>
            </div>
            <div className={s.ring}>
              <AtlasRing rings={LAYERS} per={EXPERTS} seat={mine?.seat ?? (busy ? null : friend)} choose={() => {}} dot={dot} label={mine || (friend !== null && !busy) ? `The model’s 1,024 experts as dots, with a line to seat ${mine?.seat ?? friend}.` : 'The model’s 1,024 experts as dots, in 16 rings.'} />
              {mine && <p className={s.number} aria-hidden="true">{n(mine.seat)}</p>}
              {!mine && !busy && friend !== null && <p className={s.number} aria-hidden="true">{n(friend)}<small>your friend</small></p>}
            </div>
          </div>
          {mine && (
            <div className={s.share}><Picture id="picture" draw={draw} name={`quorum-seat-${mine.seat}.png`} url={link} title="Show them your seat" note="Your line is written on the picture, so read it once before you share it."
              text={`I told an open AI one thing about me and it called seat ${mine.seat}.\n\nWhich one are you? @quorumchamber`}
              tools={<button type="button" className={`btn btn-ghost ${s.copy}`} onClick={copy}>{copied ? 'Link copied. Send it to them' : 'Copy a link for a friend'}</button>}
              label={`Seat ${mine.seat} marked on a ring of 1,024 dots, with your line and the model’s answer beside it.`}>
              Same line, same seat, every time. Send a friend your link and they’ll see if you two match. It carries your number, not your line.
            </Picture></div>
          )}
          <p className={s.how}>How it picks: the model answers your line, and we count which experts it asks for each token, a word or a piece of one. Your seat is the one it asked far more often than it does in answers to {measured.lines} other lines we tried. That says something about your words, and nothing about you.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
