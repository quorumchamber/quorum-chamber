'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import shown from '@/data/predictable.json';
import { doorTo } from '@/lib/doors';
import { drawPredictable } from '@/lib/picture';
import { beside, FEWEST, foresee, friendIn, MOST, score, settle, surprise, tidy, type Foreseen } from '@/lib/predictable';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Predictable.module.css';

type State = { at: 'example' } | { at: 'line'; position: number } | { at: 'read' } | { at: 'done'; calls: number; seats: number } | { at: 'error'; why: string };

const TRY = ['My grandma beats everyone at poker and blames the cat', 'Roses are red, violets are blue, my laptop is hot', 'I quit my job to become a professional whistler'];
const EXAMPLE = shown.words as Foreseen[], n = (v: number) => v.toLocaleString('en-US'), PACE = 95;

/** The sentence, in color where the model saw a word coming, with its own guess over the words it didn't. */
function Sentence({ text, words }: { text: string; words: readonly Foreseen[] }) {
  const all = text.split(' ');
  return (
    <p className={s.sentence}>
      {all.map((word, i) => {
        const w = words[i], kind = !w ? s.waits : w.given || w.mark ? s.given : w.seen ? s.seen : s.missed;
        return <span key={i} className={kind} style={w?.seen ? { color: spectrumRgba(all.length < 2 ? 0.5 : i / (all.length - 1)) } : undefined}>{w?.said && <small><span className="sr-only">It expected </span>{w.said}<span className="sr-only">, you wrote </span></small>}{word}</span>;
      })}
    </p>
  );
}

export function Predictable() {
  const [draft, setDraft] = useState(''), [text, setText] = useState(shown.text), [words, setWords] = useState<Foreseen[]>(EXAMPLE), [st, setSt] = useState<State>({ at: 'example' }), [friend, setFriend] = useState<number | null>(null), [copied, setCopied] = useState(false);
  const abort = useRef<AbortController | null>(null), box = useRef<HTMLInputElement>(null), result = useRef<HTMLDivElement>(null);
  const busy = st.at === 'line' || st.at === 'read', done = st.at === 'done', got = useMemo(() => score(words), [words]), odd = useMemo(() => surprise(words), [words]);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const f = friendIn(window.location.search);
    if (f !== null) { setFriend(f); step('beat'); }
  }, []);

  const read = async (typed: string) => {
    const line = tidy(typed);
    if (busy || !line) return;
    if (line.split(' ').length <= FEWEST) { setSt({ at: 'error', why: 'That’s too short to tell. Give it a whole sentence.' }); return; }
    const ac = new AbortController(), came: Foreseen[] = [];
    let ended: { calls: number; seats: number } | null = null, broke = '';
    abort.current = ac;
    setDraft(line); setText(line); setWords([]); setCopied(false); setSt({ at: 'line', position: 0 });
    step('ask');
    try {
      const heard = foresee(line, {
        queue: (d) => setSt({ at: 'line', position: d.position }),
        start: () => setSt({ at: 'read' }),
        word: (w) => { came.push(settle(w)); },
        done: (d) => { ended = d; },
        error: (d) => { broke = d.message; },
      }, ac.signal);
      // The words come in bursts. They are shown at one pace, so there is time to be wrong-footed by each of them.
      let over = false, k = 0;
      const all = heard.then(() => { over = true; }, (e: unknown) => { over = true; throw e; });
      all.catch(() => {});
      while (!ac.signal.aborted && !(over && k >= came.length)) {
        if (k < came.length) setWords(came.slice(0, ++k));
        await new Promise((r) => setTimeout(r, PACE));
      }
      await all;
      if (broke || !ended) return setSt({ at: 'error', why: broke || 'The model stopped halfway. Try it once more.' });
      setSt({ at: 'done', ...(ended as { calls: number; seats: number }) });
      step('foreseen');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setSt({ at: 'error', why: /^(the chamber|that is|write)/.test((e as Error).message) ? `Not this time: ${(e as Error).message}.` : 'The live model can’t be reached right now. Try again in a minute.' });
    }
  };

  // On a phone the sentence comes up below the keyboard, so the page goes to it.
  useEffect(() => {
    if (st.at === 'read') { box.current?.blur(); if (window.innerWidth < 900) result.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  }, [st.at]);

  const draw = useCallback((c: HTMLCanvasElement, face: string) => { if (done) drawPredictable(c, { words, percent: got.percent }, face); }, [done, words, got.percent]);
  const link = doorTo('predictable', got.percent);
  const copy = () => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('passed'); }, () => {});
  const again = () => { setDraft(''); box.current?.focus(); box.current?.scrollIntoView({ block: 'center' }); };

  return (
    <>
      <Came to="predictable" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>How predictable</Words> <span className="lit"><Words>are you?</Words></span></h1>
            <p className="lede">{friend === null ? 'Write a sentence. An open AI reads it one word at a time and says what it expects next, before it looks.' : `Your friend’s sentence came out ${friend}% predictable. Write one it has a harder time with.`}</p>
          </header>
          <form className={s.form} onSubmit={(e) => { e.preventDefault(); void read(draft); }}>
            <div className={s.bar}>
              <input ref={box} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Any sentence, in your own words" aria-label="Your sentence" aria-describedby="predictable-note" maxLength={MOST} autoComplete="off" enterKeyHint="go" />
              <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>Read me</button>
            </div>
            <div className={s.tries} role="group" aria-label="Or try one of these">
              {TRY.map((x) => <button key={x} type="button" disabled={busy} onClick={() => void read(x)}>{x}</button>)}
            </div>
            <p id="predictable-note" className={s.note}>OLMoE 7B, a smaller open model, reads it live and doesn’t keep it. English works best.</p>
          </form>
          <div ref={result} className={s.result} aria-live="polite" aria-busy={busy}>
            <p className={s.kind}>{st.at === 'example' ? 'For example' : st.at === 'line' ? (st.position > 0 ? `${n(st.position)} in line before you` : 'On its way to the model') : st.at === 'read' ? 'Reading one word ahead' : st.at === 'error' ? st.why : 'Your sentence'}</p>
            <Sentence text={text} words={words} />
            <p className={s.key}><span>In color, it saw the word coming.</span> <span><b>In amber</b>, what it expected instead.</span></p>
            {(done || st.at === 'example') && (
              <div className={s.says}>
                <h2>{got.percent}% predictable.</h2>
                <div>
                  <p>It saw {got.seen} of {got.of} words coming.{odd && <> After “{odd.after}” it was {odd.sure}% sure of <b>{odd.said}</b>. {done ? 'You' : 'We'} wrote “{odd.word}”.</>}{done && friend !== null && <> {beside(got.percent, friend)}</>}</p>
                  {done && <p>To read you it made {n(st.calls)} calls to {n(st.seats)} of its 1,024 experts. Each expert is a seat, and we pay holders for the work their seats do.</p>}
                  {done && <div className={s.acts}><Link href="/seat/#claim" className="btn btn-primary">Take a seat</Link><button type="button" className="btn btn-ghost" onClick={again}>Try another sentence</button></div>}
                </div>
              </div>
            )}
          </div>
          {done && (
            <div className={s.share}><Picture id="picture" draw={draw} name={`quorum-${got.percent}-percent-predictable.png`} url={link} title="Show them how it read you" note="Your sentence is written on the picture, so read it once before you share it."
              text={`An open AI read my sentence one word ahead and saw ${got.seen} of ${got.of} words coming.\n\nHow predictable are you? @quorumchamber`}
              tools={<button type="button" className={`btn btn-ghost ${s.copy}`} onClick={copy}>{copied ? 'Link copied. Send it to them' : 'Dare a friend with a link'}</button>}
              label={`Your sentence, in color where the model saw the word coming. ${got.percent}% predictable.`}>
              The link carries your {got.percent}% and nothing you wrote. Whoever opens it has to write something harder to guess.
            </Picture></div>
          )}
          <aside className={s.poem}>
            <p><b>GLM-5.2 took a test like this on a Christmas poem</b> and saw 20 of 21 coming, with every one of its experts answered by a packed seat.</p>
            <Link className="btn btn-ghost" href="/poem/">See what it expected</Link>
          </aside>
          <p className={s.how}>How it scores: before each word, the model gives every word it knows a chance. If its first choice is the word you wrote, it saw you coming. The first word is free, commas don’t count, and a guess is finished by the model itself. The number is about one sentence, so write another and it changes.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
