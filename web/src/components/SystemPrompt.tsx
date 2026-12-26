'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { brand } from '@/lib/brand';
import { chat } from '@/lib/floor';
import { FORTY } from '@/lib/forty';
import { askOf, judge, LONGEST, lost, OURS, PLAIN, right, TRIES, WITH_OURS, WITH_PLAIN, won, type Answer } from '@/lib/promptTest';
import { step } from '@/lib/step';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './SystemPrompt.module.css';

/** Questions out at once, so that whoever else is asking hardly notices. */
const AT_ONCE = 5;
const ALL = FORTY.length, BEST = right(WITH_PLAIN), OUR = right(WITH_OURS);
const find = (q: string) => FORTY.findIndex((t) => t[1].includes(q));
/** The one that is open at first, and three further down: short to read, and nobody has to look the answer up. */
const OPEN = find('Anna'), SHOWN = ['3, 6, 12, 24', '24 eggs', '4 coffees'].map(find);
/** The start of a long answer. */
const start = (t: string) => (t.length <= 280 ? t : `${t.slice(0, 280).replace(/\s+\S*$/, '')} …`);
type Board = readonly (Answer | undefined)[];
type Phase = 'kept' | 'blank' | 'on' | 'over' | 'error';
const times = (n: number) => (n === 1 ? 'one answer' : `${n} answers`);

function Said({ who, a, waiting }: { who: string; a?: Answer; waiting?: boolean }) {
  return (
    <div className={s.said} data-right={a ? a.right : undefined}>
      <p className={s.by}>{who}{a && <b>{a.right ? 'Right' : 'Wrong'}</b>}</p>
      <p>{a ? start(a.said) || 'It said nothing.' : waiting ? 'Being answered' : 'Not asked yet'}</p>
    </div>
  );
}

/** Forty questions with somebody's system prompt in front of them, next to the same forty with one plain line. */
export function SystemPrompt() {
  const [text, setText] = useState(OURS), [asked, setAsked] = useState(OURS), [board, setBoard] = useState<Board>(WITH_OURS), [phase, setPhase] = useState<Phase>('kept'), [at, setAt] = useState(OPEN);
  const ac = useRef<AbortController | null>(null), quiet = useRef(false), top = useRef<HTMLDivElement>(null), touched = useRef(false);
  useEffect(() => {
    quiet.current = new URLSearchParams(window.location.search).has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'prompt-phone' : 'prompt');
    return () => ac.current?.abort();
  }, []);

  const edit = (v: string) => {
    setText(v);
    if (phase === 'on') return;
    const known = TRIES.find((t) => t.prompt === v.trim());
    setAsked(v.trim()); setBoard(known?.kept ?? []); setPhase(known ? 'kept' : 'blank');
    // What is open below the board should say something about this prompt.
    if (known && !lost(known.kept).includes(at)) setAt(lost(known.kept)[0] ?? at);
  };

  const run = async () => {
    const prompt = text.trim();
    if (!prompt) return;
    ac.current?.abort();
    const { signal } = (ac.current = new AbortController());
    setAsked(prompt); setBoard([]); setPhase('on'); touched.current = false;
    if (!quiet.current) step('tested');
    requestAnimationFrame(() => { const b = top.current?.getBoundingClientRect(); if (b && (b.top < 72 || b.bottom > window.innerHeight)) top.current!.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
    let next = 0;
    const one = async (i: number) => {
      let said = '', whole = false;
      await chat(askOf(prompt, i), { token: (d) => { said += d.text; }, done: () => { whole = true; } }, signal);
      if (!whole) throw new Error('cut short');
      const a = judge(i, said);
      setBoard((b) => { const c = [...b]; c[i] = a; return c; });
      if (!a.right && WITH_PLAIN[i].right && !touched.current) { touched.current = true; setAt(i); }
    };
    const worker = async () => {
      for (let i = next++; i < ALL; i = next++) {
        // A busy minute isn't the prompt's fault: each question gets a second go.
        try { await one(i); } catch (e) { if (signal.aborted) throw e; await new Promise((r) => setTimeout(r, 2500)); await one(i); }
      }
    };
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      if (!signal.aborted) { setPhase('over'); if (!quiet.current) step('testdone'); }
    } catch {
      if (!signal.aborted) { ac.current?.abort(); setPhase('error'); }
    }
  };
  const stop = () => { ac.current?.abort(); setPhase('blank'); };

  const back = board.filter(Boolean).length, got = right(board), gone = lost(board), more = won(board), on = phase === 'on', full = back === ALL && (phase === 'over' || phase === 'kept'), worse = BEST - got;
  const tried = TRIES.find((t) => t.prompt === asked), whose = !tried ? 'yours' : asked === OURS ? 'ours' : 'this one', the = !tried ? 'Your prompt' : asked === OURS ? 'Our prompt' : tried.name;
  const what = worse > 0 ? `costs ${times(worse)}` : worse < 0 ? `wins ${times(-worse)}` : 'changes nothing', verdict = `${the} ${what}.`;
  const post = phase === 'over' && asked !== OURS && `https://x.com/intent/post?text=${encodeURIComponent(`${tried ? `“${tried.name}” in the system prompt` : 'My system prompt'} ${what}${worse ? ` out of ${ALL}` : ''}.\n\nThe same ${ALL} questions for an open AI, once with it and once with one plain line: ${got} right against ${BEST}.\n\nWhat does yours do?\n\n${brand.site}/system-prompt/`)}`;

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Does your system prompt</Words></span> <span className="lit"><Words>make the AI dumber?</Words></span></h1>
            <p className="lede">Ours did. With three sentences about us in front of every question, our live open model got {OUR} of {ALL} right. With one plain line it gets {BEST}. Paste yours and see what it does.</p>
          </header>

          <div className={s.test}>
            <form className={s.form} onSubmit={(e) => { e.preventDefault(); if (on) stop(); else void run(); }}>
              <label htmlFor="prompt">{text.trim() === OURS ? 'Our system prompt until December 26' : TRIES.some((t) => t.prompt === text.trim()) ? 'A system prompt' : 'Your system prompt'}</label>
              <textarea id="prompt" value={text} maxLength={LONGEST} spellCheck={false} readOnly={on} onFocus={(e) => { if (TRIES.some((t) => t.prompt === text)) e.target.select(); }} onChange={(e) => edit(e.target.value)} placeholder="Paste what you tell your AI before every question" />
              <p className={s.tries}>Try {TRIES.map((t) => <button key={t.name} type="button" aria-pressed={text.trim() === t.prompt} disabled={on} onClick={() => edit(t.prompt)}>{t.name.toLowerCase()}</button>)}</p>
              <div className={s.go}>
                <button type="submit" className={`btn ${on ? 'btn-ghost' : 'btn-primary'}`} disabled={!on && !text.trim()}>{on ? 'Stop' : 'Ask the 40 questions'}</button>
                {!on && text !== '' && <button type="button" className="btn btn-ghost" onClick={() => { edit(''); document.getElementById('prompt')?.focus(); }}>{TRIES.some((t) => t.prompt === text.trim()) ? 'Paste mine' : 'Clear'}</button>}
              </div>
            </form>

            <div className={s.after} role="status">
              {phase === 'error' && <p>The live demo stopped answering. Give it a minute and ask again.</p>}
              {full && (
                <>
                  <h2>{verdict}</h2>
                  <p>{gone.length ? `It misses ${gone.length === 1 ? 'one question' : `${gone.length} questions`} that one plain line gets right${more.length ? ` and gets ${more.length === 1 ? 'one' : more.length} that the plain line misses` : ''}. ` : 'Everything one plain line gets right, it gets right too. '}{phase === 'kept' ? 'That was on December 26. Ask again and the model answers all 40 now.' : worse > 0 ? 'Take one sentence out and ask again. You’ll soon know which one it was.' : 'Whatever it says, this model can work with it.'}</p>
                  {post && <p className={s.go}><a className="btn btn-ghost" href={post} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post the result</a></p>}
                </>
              )}
            </div>

            <div className={s.board} ref={top}>
              <div className={s.score} aria-live="polite">
                <p><b>{BEST}</b><span>right with one plain line</span></p>
                <p data-yours=""><b>{back ? got : '–'}</b><span>{on ? `right with ${whose}, ${back} of ${ALL} back` : `right with ${whose}`}</span></p>
              </div>
              <div className={s.cells} role="group" aria-label="The 40 questions">
                {FORTY.map(([, q], i) => {
                  const a = board[i], p = WITH_PLAIN[i];
                  return (
                    <button key={q} type="button" aria-pressed={at === i} aria-label={`${q} ${p.right ? 'Right' : 'Wrong'} with the plain line${a ? `, ${a.right ? 'right' : 'wrong'} with ${whose}` : ''}`} onClick={() => { touched.current = true; setAt(i); }}>
                      <i data-is={p.right ? 'right' : 'wrong'} /><i data-is={!a ? undefined : a.right ? 'right' : p.right ? 'lost' : 'wrong'} />
                    </button>
                  );
                })}
              </div>
              <p className={s.key}><span><i data-is="right" />Right</span><span><i data-is="lost" />Lost with {whose}</span><span><i data-is="wrong" />Wrong both ways</span></p>
              <section className={s.one} aria-label="One question">
                <h2>{FORTY[at][1]}</h2>
                <Said who="With one plain line" a={WITH_PLAIN[at]} />
                <Said who={`With ${whose}`} a={board[at]} waiting={on} />
              </section>
            </div>
          </div>

          <section className={s.ours} aria-labelledby="ours">
            <h2 id="ours">What our three sentences did</h2>
            <ul>
              {SHOWN.map((i) => (
                <li key={i}>
                  <h3>{FORTY[i][1]}</h3>
                  <p><span>With them</span> {WITH_OURS[i].said}</p>
                  <p><span>Without</span> {WITH_PLAIN[i].said}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className={s.why} aria-labelledby="why">
            <h2 id="why">So we stopped introducing ourselves</h2>
            <div>
              <p>The model used to hear who we are before it heard your question. It’s a small one, and it couldn’t put that out of its mind. Asked who owned a boat in April, it went on about Quorum’s experts for 180 words before it got to Omar.</p>
              <p>Asking it to be brief wasn’t the trouble. “Answer briefly.” on its own still gets 31. It was the description, true and harmless as it was, that had nothing to do with the question.</p>
              <p>Now it starts with “{PLAIN}” and hears about Quorum when somebody asks about Quorum.</p>
            </div>
          </section>

          <p className={s.note}>The model is OLMoE, an open 7B model cut into 1,024 seats on six computers we rent. Bigger models may mind less; we’ve only measured this one. The 40 questions are our own, we wrote them after we had picked the plain line with 56 others, and a machine checks the answers, so a clever wrong one can slip through. Five of them ask for an answer in an exact form, like one word and nothing else, and breaking that counts as wrong. What you paste goes to our demo, stays in its memory for ten minutes at most and isn’t written down. Leave passwords out all the same.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
