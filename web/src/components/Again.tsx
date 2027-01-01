'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import kept from '@/data/again.json';
import { checkOf, linkOf, marksOf, messagesOf, MOST, newSeed, readLink, rulerOf, TEMPERATURE, toldFor, type Mark, type Run, type Told } from '@/lib/again';
import { brand } from '@/lib/brand';
import { leaveTold } from '@/lib/carry';
import { chat } from '@/lib/floor';
import { step } from '@/lib/step';
import { wordsOf, type Token } from '@/lib/wordtrace';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import box from './WordTrace.module.css';
import s from './Again.module.css';

/** first: an answer being written for the first time. again: one being written once more, over the bars of the first. */
type Doing = 'rest' | 'first' | 'again';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const eights = (h: string) => h.match(/.{8}/g)!;
/** Long enough for somebody who opened a link to see the bars before they fill. */
const BREATH = 1400;

function Digits({ of, with: other }: { of: string | null; with?: string | null }) {
  const pair = other ? eights(other) : null;
  return <code className={box.digits}>{(of ? eights(of) : Array<string>(8).fill('········')).map((p, i) => <span key={i} data-same={pair ? p === pair[i] : undefined}>{p}</span>)}</code>;
}

export function Again() {
  const [run, setRun] = useState<Run>({ ...kept, told: 'first' }), [text, setText] = useState<string[] | null>(kept.words), [from, setFrom] = useState<'us' | 'sent' | 'you'>('us');
  const [doing, setDoing] = useState<Doing>('rest'), [line, setLine] = useState(0), [print, setPrint] = useState<string | null>(null), [why, setWhy] = useState(''), [draft, setDraft] = useState(''), [copied, setCopied] = useState(false), [cut, setCut] = useState(false);
  const tokens = useRef<Token[]>([]), stop = useRef<AbortController | null>(null), told = useRef<HTMLElement>(null), own = useRef<HTMLInputElement>(null);

  /** Asks the floor and keeps the page up to date with every word. Resolves to the fingerprint, or null when it broke off. */
  const write = async (what: Doing, q: string, seed: string, max: number, was: Told) => {
    const ac = (stop.current = new AbortController());
    let got: string | null = null, broke = '';
    tokens.current = [];
    setDoing(what); setWhy(''); setLine(0); setPrint(null); setText([]); setCopied(false);
    try {
      await chat({ messages: messagesOf(q, was), maxTokens: max, seed, temperature: TEMPERATURE }, {
        queue: (d) => setLine(d.position),
        token: (d) => { setLine(0); tokens.current.push({ text: d.text, e: d.e }); setText(wordsOf(tokens.current).map((w) => w.text)); },
        done: (d) => { got = d.fingerprint; },
        error: (d) => { broke = d.message; },
      }, ac.signal);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      broke = 'the live model can’t be reached right now; try again in a minute';
    }
    setDoing('rest');
    if (!got) setWhy(`${(broke || 'the answer stopped before its end').replace(/^./, (c) => c.toUpperCase())}.`);
    return got as string | null;
  };

  const again = async (r = run) => {
    step('again-run');
    const p = await write('again', r.q, r.seed, r.max, r.told);
    if (p) { setPrint(p); if (p === r.print) step('again-same'); }
  };

  const ask = async () => {
    const q = draft.trim(), seed = newSeed(), was = toldFor(q);
    if (!q || doing !== 'rest') return;
    step('ask');
    setFrom('you'); setDraft(''); setCut(false);
    setRun({ q, seed, max: MOST, print: '', marks: [], told: was });
    const p = await write('first', q, seed, MOST, was), words = wordsOf(tokens.current).map((w) => w.text);
    if (!p) return;
    if (!words.length) return setWhy('The model had nothing to say to that. Try another question.');
    const r = { q, seed, max: MOST, print: p, marks: marksOf(words, rulerOf()), told: was };
    setRun(r);
    window.history.replaceState(null, '', linkOf(r));
  };

  // Somebody was sent here: the bars of the answer they were sent, and then the model writes it again.
  useEffect(() => {
    let t = 0;
    const open = () => {
      const r = readLink(window.location.hash);
      if (!r) { setCut(window.location.hash.length > 1); return; }
      stop.current?.abort();
      setFrom('sent'); setRun(r); setText([]); setPrint(null); setDoing('rest'); setCut(false);
      window.clearTimeout(t);
      const go = () => { if (document.hidden) { document.addEventListener('visibilitychange', go, { once: true }); return; } t = window.setTimeout(() => void again(r), BREATH); };
      go();
    };
    open();
    window.addEventListener('hashchange', open);
    return () => { window.clearTimeout(t); window.removeEventListener('hashchange', open); stop.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const words = text ?? [], marks: Mark[] = run.marks, busy = doing !== 'rest', over = !!print, seen = over ? words.length : Math.max(0, words.length - 1);
  /** A word is finished when the next one starts, or the answer ends. */
  const looks = (i: number) => (doing !== 'again' && !over ? 'plain' : i >= seen ? 'new' : marks[i] && checkOf(words[i], i) === marks[i].check ? 'same' : 'other');
  const same = over && print === run.print, ticked = words.slice(0, seen).filter((_, i) => looks(i) === 'same').length;
  const link = run.print ? `${brand.site}${linkOf(run)}` : '';
  const post = `${from === 'you' ? 'I' : 'Somebody'} asked an open AI “${run.q.length > 90 ? `${run.q.slice(0, 88)}…` : run.q}”\n\nOpen this and it writes the same answer again, word for word.`;
  const copy = () => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('again-copy'); window.setTimeout(() => setCopied(false), 1800); }, () => {});
  return (
    <>
      <Came to="again" />
      <Nav solid />
      <main className={box.page}>
        <div className="wrap">
          <header className={box.head}>
            <h1 className="display" data-r=""><span><Words>Run an AI answer</Words></span> <span className="lit"><Words>a second time.</Words></span></h1>
            <p className="lede">Every answer our live model gives can be a link. Whoever opens it sees the model write that answer again from scratch, and it has to come out the same.</p>
          </header>

          <section className={box.say} aria-label="The answer" ref={told}>
            <p className={s.who}>{from === 'sent' ? 'Somebody asked an open AI' : from === 'you' ? 'You asked' : 'We asked'}</p>
            <p className={s.q}>{run.q}</p>
            <p className={s.words} data-doing={doing} data-long={Math.max(words.length, marks.length) > 60 || undefined} aria-busy={busy}>
              {Array.from({ length: Math.max(words.length, doing === 'first' ? 0 : marks.length) }, (_, i) => (
                <span key={i} data-is={i < words.length ? looks(i) : 'bar'} style={i < words.length ? undefined : { width: `${marks[i].wide / 4}em` }}>{words[i] ?? ''}</span>
              )).flatMap((w, i) => (i ? [' ', w] : [w]))}
              {doing === 'first' && !words.length && <span data-is="bar" style={{ width: '4em' }} />}
            </p>
            <div className={s.row}>
              <p className={s.how} role="status" data-same={same || undefined} data-off={(over && !same) || undefined}>
                {why || (over ? (same ? `The same ${words.length} words, and the same fingerprint. Nothing moved.` : 'This isn’t the answer the link was made for. Either the link was changed on its way, or the model has been changed since.')
                  : line > 0 ? (line === 1 ? 'One answer ahead of this one' : `${line} answers ahead of this one`)
                  : doing === 'first' ? 'Writing it for the first time' : doing === 'again' ? (words.length ? `${ticked} of ${marks.length} words the same so far` : 'Reading the question again')
                  : from === 'sent' ? `${marks.length} words. The model is about to write them again.` : from === 'you' ? 'That was the first time. Run it again, or let somebody else do it.' : 'That was the first time.')}
              </p>
              <div className={s.do}>
                {over && from !== 'you'
                  ? <button type="button" className="btn btn-primary" onClick={() => { own.current?.focus({ preventScroll: true }); own.current?.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); }}>Ask it yourself</button>
                  : <button type="button" className="btn btn-primary" onClick={() => void again()} disabled={busy || !run.print}>{busy ? 'Writing' : over ? 'Once more' : 'Run it again'}</button>}
                <button type="button" className="btn btn-ghost" onClick={copy} disabled={!link || busy}>{copied ? 'Copied' : 'Copy the link'}</button>
                <a className="btn btn-ghost" aria-disabled={!link || busy || undefined} href={`https://x.com/intent/post?text=${encodeURIComponent(post)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noopener noreferrer" onClick={(e) => { if (!link || busy) e.preventDefault(); else step('post'); }}>Post it</a>
              </div>
            </div>
            {cut && <p className={box.why}>That link was cut off on its way here, so this is one of ours. Ask for the whole link, or ask the model something yourself.</p>}
          </section>

          <section className={s.prints} aria-label="The two fingerprints" data-same={same || undefined}>
            <div><h2>The first time</h2><Digits of={run.print || null} /></div>
            <div><h2>Just now</h2><Digits of={print} with={print ? run.print : null} /></div>
            <p>A fingerprint covers the score the model gave every word it could have said, at every step. One bit off anywhere and it’s a different number.</p>
          </section>

          <section className={s.own}>
            <h2 className="display">Make a link of your own</h2>
            <form className={box.ask} onSubmit={(e) => { e.preventDefault(); told.current?.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); void ask(); }}>
              <input ref={own} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask the live model something" aria-label="Your question" maxLength={300} autoComplete="off" enterKeyHint="send" />
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Writing' : 'Ask'}</button>
            </form>
            <p>The question and the fingerprint travel inside the link, so whoever has the link can read the question. It’s a small model. Don’t lean on it for facts.</p>
          </section>

          <section className={box.books}>
            <h2 className="display">Why it comes out the same</h2>
            <p>An AI usually answers you differently each time, and you take it on trust that the model you asked for is the one that ran. Here you can run it again and look.</p>
            <dl>
              <div><dt>The dice are in the link</dt><dd>A model picks each word with a roll of dice. The link carries the number those rolls start from, so they fall the same way for everybody who opens it.</dd></div>
              <div><dt>The experts count in whole numbers</dt><dd>The model is cut into 1,024 seats on six machines of ours, and any holder can keep some at home. A seat multiplies in whole numbers, so nothing gets rounded differently on somebody else’s computer. <Link href="/seat/">Take a seat</Link></dd></div>
              <div><dt>The weights are pinned on Solana</dt><dd>Swap one expert for a cheaper one, and every answer that calls it gets another fingerprint. The number all the seats fold down to changes too, and that number is on Solana. <Link href="/word/" onClick={() => { if (tokens.current.length) leaveTold(run.q, tokens.current); }}>Follow a word down to it</Link></dd></div>
            </dl>
          </section>

          <section className={s.glm}>
            <h2 className="display">Built for GLM-5.2</h2>
            <p>What answers here is OLMoE, a small open model. GLM-5.2 is a hundred times its size and cut the same way, into 19,200 seats that count in whole numbers too. Its seats are open to claim on Solana, held ahead of the floor that will call them.</p>
            <p className={box.go}><Link className="btn btn-primary" href="/live/">Watch the seats answer</Link><Link className="btn btn-ghost" href="/run-glm-5-2/">What GLM-5.2 takes</Link></p>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
