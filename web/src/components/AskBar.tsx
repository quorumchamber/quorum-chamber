'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type PointerEvent } from 'react';
import { A_TEXT, leaveAsk, leaveSeat, leaveText } from '@/lib/ask';
import { firstAsk, leaveSoon, mayBeginHere, newSoon } from '@/lib/begin';
import { noteOn } from '@/lib/notes';
import { newSeed } from '@/lib/again';
import { listen, Page } from '@/lib/sit';
import { pauseAfter, worthBeginning, type Soon } from '@/lib/soon';
import { spectrumRgba } from '@/lib/spectrum';
import { nearSeat } from '@/lib/nearSeat';
import { step } from '@/lib/step';
import { EXPERTS } from '@/lib/which';
import s from './AskBar.module.css';

/** How fast its words come, how many of the newest stay bright, and how long a page that is only looked at is read to. */
const PACE_MS = 250, FRESH = 3, STAY_MS = 180_000, AGAIN_MS = 20_000, TRIES = 3;
/** One press asks these. The model has a good answer to each. */
const PICKS = ['How many r’s in strawberry?', 'What is a black hole?', 'Why do cats purr?'];
/** What the empty box offers; pressing Ask on an empty box asks it. */
const OFFER = 'Why is the sky blue?';
type Book = { page: Page; have: string[]; base: number; shown: number; called: Set<number> };
const blank = (base = 0): Book => ({ page: new Page(2), have: [], base, shown: base, called: new Set() });

/** The live chamber's question box, on the front page, over what the model is reading right now. The answer is written on /live/. */
export function AskBar() {
  const [q, setQ] = useState(''), [seat, setSeat] = useState<number | null>(null), [title, setTitle] = useState(''), [wait, setWait] = useState(false), [off, setOff] = useState(false), [, turn] = useState(0);
  const box = useRef<HTMLDivElement>(null), book = useRef<Book>(blank()), router = useRouter();
  // The answer begins while its question is still in the box, and /live/ takes it from here.
  const soon = useRef<Soon | null>(null), pause = useRef<ReturnType<typeof setTimeout>>(undefined), [begun, setBegun] = useState(false), [early, setEarly] = useState(false);
  const begin = (text: string, after: number) => {
    clearTimeout(pause.current); soon.current?.drop(); setBegun(false);
    if (!worthBeginning(text) || noteOn(text)) return;
    pause.current = setTimeout(async () => { if (await mayBeginHere()) (soon.current ??= newSoon()).begin({ ...firstAsk(text), seed: newSeed() }, () => setBegun(true)); }, after);
  };
  useEffect(() => () => { clearTimeout(pause.current); soon.current?.drop(); }, []);
  // A pointer resting on a question, or a finger landing on it, already starts its answer.
  const nearly = (text: string) => ({
    onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse') begin(text, 60); },
    onPointerLeave: (e: PointerEvent) => { if (e.pointerType === 'mouse') begin(q, pauseAfter(q)); },
    onPointerDown: (e: PointerEvent) => { if (e.pointerType !== 'mouse') begin(text, 0); },
  });
  const go = (text: string) => {
    const asked = text.trim() || OFFER;
    clearTimeout(pause.current);
    if (soon.current?.press(firstAsk(asked))) { leaveSoon(soon.current); soon.current = null; }
    leaveAsk(asked); step('homeask'); router.push('/live/');
  };

  // It is read to a page somebody looks at, and only while the box is on screen.
  useEffect(() => {
    let ac: AbortController | null = null, seen = false, left = STAY_MS, since = 0, tries = 0, seatNow: number | null = null, again: ReturnType<typeof setTimeout> | undefined, gone = false;
    const add = (b: Book) => b.page.add(b.shown, b.have[b.shown++ - b.base]);
    const open = async () => {
      const mine = (ac = new AbortController());
      since = performance.now();
      const enough = setTimeout(() => mine.abort(), left);
      try {
        await listen(seatNow, {
          seat: (d) => {
            seatNow = d.seat; tries = 0;
            const b = (book.current = blank(d.from));
            b.have = [...d.words];
            while (b.shown < b.base + b.have.length) add(b);
            setSeat(d.seat); setTitle(d.title); setWait(false); setOff(false); turn((v) => v + 1);
          },
          read: (d) => {
            const b = book.current;
            if (d.from !== b.base + b.have.length) return;
            b.have.push(...d.words);
            for (const c of d.calls) b.called.add(d.from + c[1]);
            setWait(false);
          },
          wait: () => setWait(true),
        }, mine.signal, { look: true });
      } catch {}
      clearTimeout(enough);
      left -= performance.now() - since;
      if (gone || ac !== mine) return;
      ac = null;
      if (mine.signal.aborted) return;
      setOff(true);
      if (++tries < TRIES) again = setTimeout(look, AGAIN_MS);
    };
    const look = () => {
      const on = seen && !document.hidden && left > 1000;
      if (on && !ac) { clearTimeout(again); void open(); } else if (!on && ac) { const was = ac; ac = null; was.abort(); }
    };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; look(); }, { threshold: 0.2 });
    // The planet comes first.
    const start = setTimeout(() => { if (box.current) io.observe(box.current); }, 600);
    document.addEventListener('visibilitychange', look);
    const pace = setInterval(() => {
      const b = book.current, behind = b.base + b.have.length - b.shown;
      if (behind <= 0) return;
      for (let i = behind > 10 ? 2 : 1; i > 0; i--) add(b);
      turn((v) => v + 1);
    }, PACE_MS);
    return () => { gone = true; ac?.abort(); clearTimeout(start); clearTimeout(again); clearInterval(pace); io.disconnect(); document.removeEventListener('visibilitychange', look); };
  }, []);

  const b = book.current, id = off ? null : seat, on = (w: { from: number; to: number }) => { for (let i = w.from; i < w.to; i++) if (b.called.has(i)) return true; return false; };
  return (
    <form className={s.ask} action="/live/" onSubmit={(e) => { e.preventDefault(); go(q); }}>
      <div className={s.box}>
        <div className={s.bar}>
          <input value={q} onChange={(e) => { setQ(e.target.value); begin(e.target.value, pauseAfter(e.target.value)); }} onPaste={(e) => {
            // One line has no room for a text, so it goes on to the chamber, which has.
            const t = e.clipboardData.getData('text/plain');
            if (t.trim().length < A_TEXT) return;
            e.preventDefault(); leaveText(q.trim() ? `${q.trim()}\n\n${t}` : t); step('homepaste'); router.push('/live/');
          }} onFocus={() => { router.prefetch('/live/'); void mayBeginHere().then(setEarly); }} placeholder={`Try “${OFFER}”`} aria-label="Your question to the live model" aria-describedby="ask-note" maxLength={1200} autoComplete="off" enterKeyHint="send" />
          <button type="submit" className="btn btn-primary" {...(q.trim() ? {} : nearly(OFFER))}>Ask</button>
        </div>
        <div className={s.picks} role="group" aria-label="Questions to start with">
          {PICKS.map((p) => <button key={p} type="button" {...nearly(p)} onClick={() => { step('homepick'); go(p); }}>{p}</button>)}
        </div>
        <div ref={box} className={s.book}>
          <div className={s.top}>
            <span className={s.says}><i className={off && !begun ? s.off : undefined} />{begun ? 'Your answer has started' : off ? 'An open 7B model' : wait ? 'Answering somebody' : title ? `Reading ${title}` : 'Opening its book'}</span>
            <Link href={id === null ? '/sit/' : `/sit/?seat=${id}`} className={s.take} {...nearSeat} onClick={() => { if (id !== null) leaveSeat(id); step('homesit'); }}>{id === null ? 'Take a seat in it' : `Take seat ${id.toLocaleString('en-US')}`}</Link>
          </div>
          <div className={s.text} style={{ ['--hue' as string]: spectrumRgba(id === null ? 0.5 : (id % EXPERTS) / (EXPERTS - 1), 1) }}>
            {off ? <p className={s.still}>It runs split across six machines, and every part of it is a seat.</p>
              : b.page.all.map((p) => <p key={p.key}>{p.words.map((w) => <Fragment key={w.from}><span className={`${on(w) ? s.called : ''} ${w.to > b.shown - FRESH ? s.fresh : ''}`}>{w.text}</span> </Fragment>)}</p>)}
          </div>
        </div>
      </div>
      <p id="ask-note" className={s.note}>{id !== null && <>Underlined words call seat {id.toLocaleString('en-US')}. Your browser can take it without a wallet. </>}A smaller open model, OLMoE 7B, reads and answers for now{early ? ', and starts on your answer while you type' : ''}. Leave out anything private.</p>
    </form>
  );
}
