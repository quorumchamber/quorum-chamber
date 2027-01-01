'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import kept from '@/data/sort.json';
import { told } from '@/lib/floor';
import { asking, CODE, kindsOf, linesOf, MOST_KINDS, MOST_LINES, NAME, sortAll, SURE, TRIES, type Said } from '@/lib/sort';
import { step } from '@/lib/step';
import { csv, sheet } from '@/lib/table';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './SortPage.module.css';

/** A color for each kind, as strong on the list as on its tray. */
const INK = ['#8fc7ff', '#ffd447', '#ff9e7a', '#c9b6ff', '#8fe0ae', '#ffabd0', '#d8d3c4', '#e0ea6a'];
const EXAMPLE = ['urgent', 'can wait', 'ideas', 'thanks', 'bugs', 'money', 'family', 'other'];
const BLANK = ['', '', ''];
type Got = Said & { /** Put there by hand. */ mine?: true };
type Phase = 'kept' | 'blank' | 'on' | 'over' | 'error';
const FIRST: Got[] = kept.said.map(([kind, sure]) => ({ kind, sure }));
const ink = (i: number) => ({ '--ink': INK[i % INK.length] }) as CSSProperties;
const many = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;

export function SortPage() {
  const [text, setText] = useState(TRIES[0].lines.join('\n')), [kinds, setKinds] = useState<string[]>([...TRIES[0].kinds]), [got, setGot] = useState<readonly (Got | undefined)[]>(FIRST), [phase, setPhase] = useState<Phase>('kept');
  const [took, setTook] = useState(kept.ms), [ahead, setAhead] = useState(0), [copied, setCopied] = useState(false), [lang, setLang] = useState('Google Sheets'), [codeCopied, setCodeCopied] = useState(false);
  const ac = useRef<AbortController | null>(null), read = useRef<{ kinds: string; ac: AbortController } | null>(null), quiet = useRef(false), area = useRef<HTMLTextAreaElement>(null), trays = useRef<HTMLUListElement>(null);
  useEffect(() => {
    quiet.current = new URLSearchParams(window.location.search).has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'sort-phone' : 'sort');
    return () => { ac.current?.abort(); read.current?.ac.abort(); };
  }, []);

  const lines = useMemo(() => linesOf(text), [text]), { names, at: trayOf } = kindsOf(kinds), on = phase === 'on', can = lines.length > 0 && names.length > 1, example = TRIES.find((t) => t.lines.join('\n') === text);
  const shown = kinds.length && phase !== 'blank', doubted = (g: Got | undefined) => !!g && !g.mine && g.sure < SURE, doubts = got.filter(doubted).length;

  /** The names can be read before the list is there, and the first line is sorted a second sooner. */
  const readNames = (kinds: readonly string[]) => {
    const { names } = kindsOf(kinds), key = names.join('\n');
    if (names.length < 2 || on || read.current?.kinds === key) return;
    read.current?.ac.abort();
    read.current = { kinds: key, ac: new AbortController() };
    told('sort', { kinds: names, lines: [], test: true }, {}, read.current.ac.signal).catch(() => {});
  };

  const run = async (text: string, kinds: string[]) => {
    const { names, at } = kindsOf(kinds), lines = linesOf(text);
    if (!lines.length || names.length < 2) return;
    ac.current?.abort();
    const { signal } = (ac.current = new AbortController()), t0 = performance.now(), said: (Got | undefined)[] = Array(lines.length).fill(undefined);
    let drawn = 0;
    setGot(said.slice()); setPhase('on'); setAhead(0); setCopied(false);
    if (!quiet.current) { step('sorted'); if (!TRIES.some((t) => t.lines.join('\n') === text)) step('sortown'); }
    try {
      await sortAll(lines.map((l) => l.text), names, (body, on) => told('sort', { ...body, ...(quiet.current && { test: true }) }, on, signal), (i, g) => {
        said[i] = { ...g, kind: at[g.kind] };
        drawn ||= requestAnimationFrame(() => { drawn = 0; if (!signal.aborted) { setAhead(0); setGot(said.slice()); } });
      }, setAhead);
      cancelAnimationFrame(drawn);
      if (signal.aborted) return;
      setGot(said.slice()); setTook(performance.now() - t0); setPhase('over');
    } catch {
      if (signal.aborted) return;
      ac.current?.abort(); cancelAnimationFrame(drawn); setPhase('error');
    }
  };
  const blank = () => { ac.current?.abort(); setGot([]); setPhase('blank'); };
  const pick = (t: (typeof TRIES)[number]) => { const text = t.lines.join('\n'); setText(text); setKinds([...t.kinds]); void run(text, [...t.kinds]); };
  const edit = (v: string) => {
    // Somebody's own list in place of an example: its kinds go too.
    if (example && !v.startsWith(text.slice(0, 12))) setKinds(BLANK);
    setText(v); blank();
  };
  const clear = () => { setText(''); setKinds(BLANK); blank(); area.current?.focus(); };
  const rename = (i: number, v: string) => setKinds((k) => k.map((x, j) => (j === i ? v : x)));
  const add = () => { setKinds((k) => [...k, '']); requestAnimationFrame(() => trays.current?.querySelector<HTMLInputElement>('li:last-child input')?.focus()); };
  const drop = (i: number) => { setKinds((k) => k.filter((_, j) => j !== i)); blank(); };
  const move = (line: number, kind: number) => setGot((g) => g.map((x, i) => (i === line ? { kind, sure: 1, mine: true } : x)));

  const rows = lines.flatMap((l, i) => (got[i] ? [[l.text, kinds[got[i].kind]?.trim() ?? '']] : [])), took_ = () => { if (!quiet.current) step('sorttake'); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(sheet(['line', 'kind'], rows)); setCopied(true); window.setTimeout(() => setCopied(false), 1600); took_(); } catch { setCopied(false); }
  };
  const save = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([csv(['line', 'kind'], rows)], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = 'sorted.csv'; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); took_();
  };
  const real = names.length > 1 ? names : [...TRIES[0].kinds], code = CODE[lang](real), { ask, reply } = asking(real);
  const copyCode = () => void navigator.clipboard.writeText(code).then(() => { setCodeCopied(true); window.setTimeout(() => setCodeCopied(false), 1600); }, () => {});

  const status = phase === 'error' ? 'The live chamber didn’t answer. Give it a minute and try again.'
    : on ? (ahead > 0 ? `${ahead} ahead of you` : `${got.filter(Boolean).length} of ${lines.length}`)
      : phase === 'blank' ? (lines.length && names.length < 2 ? 'Name at least two kinds.' : '')
        : `${many(got.length)} in ${(took / 1000).toFixed(1)} seconds${phase === 'kept' ? ' on the live chamber' : ''}`;

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Paste a list.</Words></span> <span className="lit"><Words>It sorts itself.</Words></span></h1>
            <p className="lede">Comments, mail, expenses, chores. Name the kinds you want, and a live open model puts every line where it belongs, a dozen at a time.</p>
          </header>

          <div className={s.desk}>
            <form className={s.list} onSubmit={(e) => { e.preventDefault(); if (on) blank(); else void run(text, kinds); }}>
              <p className={s.tries}>{TRIES.map((t) => <button key={t.name} type="button" aria-pressed={t === example} disabled={on} onPointerEnter={() => readNames(t.kinds)} onFocus={() => readNames(t.kinds)} onClick={() => pick(t)}>{t.name}</button>)}<button type="button" disabled={on} onClick={clear}>Your own</button></p>
              <div className={s.scroll}>
                <div className={s.paper}>
                  <Marks text={text} lines={lines} got={got} />
                  <textarea ref={area} value={text} readOnly={on} spellCheck={false} aria-label="The lines to sort" placeholder={'One thing on each line\nor a column from a spreadsheet'} onFocus={(e) => { if (example && matchMedia('(pointer: fine)').matches) e.target.select(); }} onChange={(e) => edit(e.target.value)} />
                </div>
              </div>
              <div className={s.go}>
                <button type="submit" className={s.make} disabled={!on && !can} onPointerEnter={() => readNames(kinds)} onFocus={() => readNames(kinds)}>{on ? 'Stop' : lines.length ? `Sort ${many(lines.length)}` : 'Sort'}</button>
                <p role="status">{status}</p>
                {lines.length >= MOST_LINES && <span>The first {MOST_LINES}, that’s all it takes</span>}
              </div>
            </form>

            <div className={s.side}>
              <ul className={s.trays} ref={trays} data-n={kinds.length}>
                {kinds.map((k, i) => {
                  const mine = shown ? got.flatMap((g, line) => (g?.kind === i ? [line] : [])) : [];
                  return (
                    <li key={i} style={ink(i)}>
                      <div className={s.name}>
                        <input value={k} maxLength={NAME} readOnly={on} aria-label={`Name of kind ${i + 1}`} placeholder={EXAMPLE[i]} spellCheck={false} autoCapitalize="off" onChange={(e) => rename(i, e.target.value)} onBlur={() => { if (phase === 'blank') readNames(kinds); }} onKeyDown={(e) => { if (e.key === 'Enter' && can && !on) void run(text, kinds); }} />
                        {shown ? <b aria-label={many(mine.length)}>{mine.length}</b> : kinds.length > 2 && <button type="button" aria-label={`Remove the kind ${k || i + 1}`} onClick={() => drop(i)}><X /></button>}
                      </div>
                      <ul className={s.slips}>
                        {mine.map((line) => lines[line] && (
                          <li key={line}>
                            <span data-unsure={doubted(got[line]) ? '' : undefined}>{lines[line].text}</span>
                            {!on && <label className={s.move}><Swap /><select value={i} aria-label={`Move “${lines[line].text.slice(0, 40)}”`} onChange={(e) => move(line, Number(e.target.value))}>{kinds.map((name, j) => <option key={j} value={j}>{name || `Kind ${j + 1}`}</option>)}</select></label>}
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
              <div className={s.foot}>
                <p>{!on && shown && phase !== 'error' && doubts > 0 && <span className={s.key}><i>Dotted</i> means it was torn between two. Look at {doubts === 1 ? 'that one' : `those ${doubts}`}</span>}</p>
                <div className={s.take}>
                  {!on && kinds.length < MOST_KINDS && <button type="button" onClick={add}>Add a kind</button>}
                  {!on && shown && rows.length > 0 && <><button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy for Sheets'}</button><button type="button" onClick={save}>Download CSV</button></>}
                </div>
              </div>
            </div>
          </div>

          <section className={s.how} aria-labelledby="how">
            <div>
              <h2 id="how">One trip a line</h2>
              <p>Ask a chatbot to sort a list and it writes the whole list out again, and loses its place on the way.</p>
              <p>Here nobody writes anything. The model reads one line, and we look at which of your names it would say next. That’s a single trip to its experts, and a dozen lines travel together. On GLM-5.2 a line would be one trip as well, with 600 experts called for every token of it.</p>
              <p>A small model leans to whichever name it heard last. So it hears all of them twice before your first line, there and back.</p>
            </div>
            <div>
              <pre className={s.said} tabIndex={0} aria-label="What the model reads for one line">{ask}{'\n\n'}{reply}<b>{lines[0]?.text ?? 'your line'}</b>{'\nKind: '}<mark style={ink(got[0]?.kind ?? 0)}>{shown && got[0] ? kinds[got[0].kind] : '?'}</mark></pre>
              <div className={s.race} role="group" aria-label="A hundred lines, asked two ways">
                <h3>A hundred lines it hadn’t seen, asked two ways</h3>
                <p><i style={{ width: '100%' }} /><b>55.9 seconds</b> “Sort each of the lines above into…” 90 of 100 right</p>
                <p data-us=""><i style={{ width: `${(16.9 / 55.9) * 100}%` }} /><b>16.9 seconds</b> One trip a line. 96 of 100 right</p>
              </div>
              <p className={s.small}>Seven lists we wrote ourselves, one after the other on the live chamber on December 27, 2026. A small test of a small model.</p>
            </div>
          </section>

          <section className={s.code} aria-labelledby="code">
            <div>
              <h2 id="code">In a spreadsheet it’s a formula</h2>
              <p>Paste the script into Google Sheets once. After that <code>=KIND(A2:A101, …)</code> fills a whole column, up to a hundred cells at a time, with the kinds you named above.</p>
              <p>From a program it’s one address and no key. It answers with a kind for every line and how sure it was.</p>
            </div>
            <div className={s.box}>
              <div className={s.bar}>
                {Object.keys(CODE).map((k) => <button key={k} type="button" aria-pressed={k === lang} onClick={() => { setLang(k); setCodeCopied(false); }}>{k}</button>)}
                <button type="button" onClick={copyCode}>{codeCopied ? 'Copied' : 'Copy'}</button>
              </div>
              <pre tabIndex={0}><code>{code}</code></pre>
            </div>
          </section>

          <dl className={s.asked}>
            <div><dt>How often is it wrong?</dt><dd>Six lines in a hundred in our own tests. Names that mean different things help: “late delivery” and “question” get mixed up when somebody asks where their parcel is. Move a line with the arrows next to it before you copy.</dd></div>
            <div><dt>What can I sort?</dt><dd>Anything that fits on a line, up to {MOST_LINES} of them, into two to {MOST_KINDS} kinds. English works best. For a note with everything in one paragraph, <Link className="link" href="/table/">make a table of it</Link>.</dd></div>
            <div><dt>Where do my lines go?</dt><dd>To the machines that run our public floor. They let go of your lines when the list is done, and of the names you gave the kinds after ten minutes at most. Leave out passwords and other people’s details.</dd></div>
            <div><dt>Who does the sorting?</dt><dd>OLMoE, a small open model cut into 1,024 seats on six machines of ours. Whoever <Link className="link" href="/seat/">holds seats</Link> looks over part of the work. Quorum is built to do the same with GLM-5.2, which isn’t running here yet.</dd></div>
          </dl>
        </div>
      </main>
      <Footer />
    </>
  );
}

/** The list again with nothing but the colors on it: it lies under the one that is typed in. */
function Marks({ text, lines, got }: { text: string; lines: ReturnType<typeof linesOf>; got: readonly (Got | undefined)[] }) {
  const out = [];
  let end = 0;
  for (const [i, l] of lines.entries()) {
    const g = got[i];
    if (!g) continue;
    out.push(text.slice(end, l.from), <mark key={i} style={ink(g.kind)}>{text.slice(l.from, l.to)}</mark>);
    end = l.to;
  }
  return <div className={s.marks} aria-hidden="true">{out}{text.slice(end)}{'\n'}</div>;
}

const X = () => <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const Swap = () => <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.5 5.5h10m0 0L9.8 2.8m2.7 2.7L9.8 8.2M13.5 11h-10m0 0l2.7-2.7M3.5 11l2.7 2.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
