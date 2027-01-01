'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import kept from '@/data/table.json';
import { chat, told } from '@/lib/floor';
import { newId } from '@/lib/readEarly';
import { step } from '@/lib/step';
import { askAll, askOf, COLUMN, csv, LONGEST, MOST_COLUMNS, named, over, partsOf, sheet, tableOf, TRIES, type Cut, type Part } from '@/lib/table';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { TableCode } from './TableCode';
import { Words } from './Words';
import s from './TablePage.module.css';

/** A marker for each column, on paper. */
const INK = ['#ffd84f', '#a5e3b0', '#ffb0c6', '#a9d1ff', '#ffbf87', '#d2c0ff'];
const EXAMPLE = ['name', 'date', 'price', 'place', 'who', 'status'];
type Row = { id: number; cells: string[]; cuts: (Cut | null)[]; /** Cells somebody put right by hand. */ mine: readonly number[] };
type Phase = 'kept' | 'blank' | 'on' | 'over' | 'error';
const rowsOf = (t: ReturnType<typeof tableOf>): Row[] => t.map((r, id) => ({ ...r, id, mine: [] }));
const FIRST = rowsOf(tableOf([{ at: 0, text: TRIES[0].text, said: kept.tokens.map(([t]) => t).join('') }]));
/** An answer token by token. 0: the form says it. 1: asked, in a trip of its own to the seats. 2: read ahead and right. */
type Said = { tokens: [text: string, how: number][]; trips: number };
const EARLIER = { tokens: kept.tokens, trips: kept.trips } as Said;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;
const ink = (i: number) => ({ '--ink': INK[i % INK.length] }) as CSSProperties;

/** The text again, with nothing but the marks on it: it lies under the one that is typed in. */
function Marks({ text, rows, at }: { text: string; rows: readonly Row[]; at: readonly [row: number, column: number] | null }) {
  const all = rows.flatMap((r) => r.cuts.flatMap((c, column) => (c && !r.mine.includes(column) ? [{ from: c[0], to: c[1], column, row: r.id }] : []))).sort((a, b) => a.from - b.from || b.to - a.to), out = [];
  let end = 0;
  for (const m of all) {
    if (m.from < end) continue;
    out.push(text.slice(end, m.from), <mark key={m.from} style={ink(m.column)} data-off={at && (at[0] !== m.row || (at[1] >= 0 && at[1] !== m.column)) ? '' : undefined}>{text.slice(m.from, m.to)}</mark>);
    end = m.to;
  }
  return <div className={s.marks} aria-hidden="true">{out}{text.slice(end)}{'\n'}</div>;
}

export function TablePage() {
  const [text, setText] = useState(TRIES[0].text), [columns, setColumns] = useState<string[]>([...TRIES[0].columns]), [rows, setRows] = useState<Row[]>(FIRST), [phase, setPhase] = useState<Phase>('kept');
  const [took, setTook] = useState(kept.ms), [line, setLine] = useState(0), [more, setMore] = useState(false), [at, setAt] = useState<readonly [number, number] | null>(null), [copied, setCopied] = useState(false), [said, setSaid] = useState(EARLIER);
  /** What the floor is reading before anybody pressed the button. The columns aren't in it, so they can still be named. */
  const early = useRef<{ id: string; text: string; ac: AbortController } | null>(null), had = useRef('');
  const ac = useRef<AbortController | null>(null), quiet = useRef(false), area = useRef<HTMLTextAreaElement>(null), result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    quiet.current = new URLSearchParams(window.location.search).has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'table-phone' : 'table');
    return () => { ac.current?.abort(); early.current?.ac.abort(); };
  }, []);
  const readAhead = (text: string) => {
    const was = early.current;
    if (!text.trim() || was?.text === text) return;
    was?.ac.abort();
    const { id, ac } = (early.current = { id: was?.id ?? newId(), text, ac: new AbortController() }), { messages, maxTokens } = askOf(partsOf(text)[0].text.trim(), columns);
    // Nobody waits for this one. Without it the table just takes a second longer.
    told('early', { id, messages, maxTokens }, {}, ac.signal).catch(() => {});
  };
  useEffect(() => {
    const more = text.length - had.current.length;
    had.current = text;
    if (phase !== 'blank' || text.trim().length < 40) return;
    const t = setTimeout(() => readAhead(text), more >= 40 ? 60 : 700);
    return () => clearTimeout(t);
  }, [text, phase]);

  const on = phase === 'on', names = named(columns), example = TRIES.find((t) => t.text === text), can = !!text.trim() && names.length > 0;
  const unsure = useMemo(() => rows.some((r) => r.cells.some((c, i) => c && !r.cuts[i] && !r.mine.includes(i))), [rows]);

  const run = async (text: string, columns: string[]) => {
    const names = named(columns);
    if (!text.trim() || !names.length) return;
    ac.current?.abort();
    const { signal } = (ac.current = new AbortController()), parts = partsOf(text), t0 = performance.now();
    const read = early.current?.text === text ? early.current.id : undefined;
    // It is read on until the question gets there, and the floor ends it.
    if (read) early.current = null;
    let cut = false, drawn = 0, trips = 0;
    const heard = new Map<Part, Said['tokens']>();
    setColumns(names); setRows([]); setPhase('on'); setLine(0); setMore(false); setAt(null); setCopied(false);
    if (!quiet.current) { step('tabled'); if (!TRIES.some((t) => t.text === text)) step('tableown'); }
    const draw = () => { drawn ||= requestAnimationFrame(() => { drawn = 0; if (!signal.aborted) setRows(rowsOf(tableOf(parts, true))); }); };
    try {
      const ask = async (part: Part) => {
        let whole = false;
        const own = new AbortController(), leave = () => own.abort();
        signal.addEventListener('abort', leave);
        await chat({ ...askOf(part.text.trim(), names, part.rest), ...(read && part === parts[0] && { early: read }) }, {
          queue: (d) => setLine(d.position),
          token: (d) => {
            part.said += d.text; setLine(0); draw();
            if (d.text) heard.set(part, [...(heard.get(part) ?? []), [d.text, d.given ? 0 : d.pass?.[0] ? 2 : 1]]);
            // It has begun to make things up, so nobody waits for the rest.
            if (!whole && d.text.includes('{') && over(part)) { whole = true; trips += (heard.get(part) ?? []).filter((t) => t[1] === 1).length; leave(); }
          },
          // One that ran out of room was closed for it: the row it was in isn't one.
          done: (d) => { if (whole) return; whole = true; trips += d.passes ?? 0; if (d.stopped === false) { cut = true; part.said = part.said.replace(/,?\{[^{]*$/, ']'); } },
        }, own.signal).catch((e) => { if (!whole) throw e; }).finally(() => signal.removeEventListener('abort', leave));
        if (!whole) throw new Error('cut short');
      };
      await askAll(parts, ask);
      cancelAnimationFrame(drawn);
      if (signal.aborted) return;
      setRows(rowsOf(tableOf(parts))); setTook(performance.now() - t0); setMore(cut); setPhase('over');
      if (trips) setSaid({ tokens: parts.flatMap((p) => heard.get(p) ?? []), trips });
    } catch {
      if (signal.aborted) return;
      ac.current?.abort(); cancelAnimationFrame(drawn); setPhase('error');
    }
  };
  const stop = () => { ac.current?.abort(); setPhase('blank'); setRows([]); };
  const pick = (t: (typeof TRIES)[number]) => { setText(t.text); void run(t.text, [...t.columns]); };
  const edit = (v: string) => {
    // Somebody's own words in place of an example: its columns go too.
    if (example && !v.startsWith(text.slice(0, 12))) setColumns(['', '', '']);
    setText(v); setRows([]); setPhase('blank'); setAt(null);
  };
  const clear = () => { setText(''); setColumns(['', '', '']); setRows([]); setPhase('blank'); area.current?.focus(); };

  const rename = (i: number, v: string) => setColumns((c) => c.map((x, k) => (k === i ? v : x)));
  const add = () => { setColumns((c) => [...c, '']); setRows((r) => r.map((x) => ({ ...x, cells: [...x.cells, ''], cuts: [...x.cuts, null] }))); requestAnimationFrame(() => result.current?.querySelector<HTMLInputElement>('th:nth-last-child(2) input')?.focus()); };
  const drop = (i: number) => {
    const without = <T,>(a: readonly T[]) => a.filter((_, k) => k !== i);
    setColumns(without); setAt(null); setRows((r) => r.map((x) => ({ ...x, cells: without(x.cells), cuts: without(x.cuts), mine: x.mine.filter((m) => m !== i).map((m) => (m > i ? m - 1 : m)) })));
  };
  const fix = (id: number, i: number, v: string) => setRows((r) => r.map((x) => (x.id !== id || x.cells[i] === v ? x : { ...x, cells: x.cells.map((c, k) => (k === i ? v : c)), mine: [...x.mine, i] })));

  const head = columns.map((c, i) => c.trim() || `Column ${i + 1}`), cells = rows.map((r) => columns.map((_, i) => r.cells[i] ?? ''));
  const took_ = () => { if (!quiet.current) step('tabletake'); };
  const copy = async () => {
    const plain = sheet(head, cells), safe = (t: string) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    const html = `<table>${[head, ...cells].map((r, k) => `<tr>${r.map((c) => (k ? `<td>${safe(c)}</td>` : `<th>${safe(c)}</th>`)).join('')}</tr>`).join('')}</table>`;
    try {
      // A document takes the table, a spreadsheet the lines.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]).catch(() => navigator.clipboard.writeText(plain));
      setCopied(true); window.setTimeout(() => setCopied(false), 1600); took_();
    } catch { setCopied(false); }
  };
  const save = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([csv(head, cells)], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = 'table.csv'; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); took_();
  };

  const mine = said !== EARLIER, size = `${said.tokens.length.toLocaleString('en-US')} tokens`, trips = `${said.trips} ${said.trips === 1 ? 'trip' : 'trips'}`;
  const count = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`;
  const status = phase === 'error' ? 'The live chamber didn’t answer. Give it a minute and try again.'
    : on ? (line > 0 ? `${line} ahead of you` : rows.length ? `${count} so far` : 'Reading it')
      : phase === 'blank' ? (!text.trim() ? '' : names.length ? '' : 'Name the columns you want. One is enough.')
        : rows.length ? `${count} in ${seconds(took)}${phase === 'kept' ? ' on the live chamber' : ''}${more ? '. There was more than it could write' : ''}` : 'It found nothing to put in these columns.';

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Paste a mess.</Words></span> <span className="lit"><Words>Get a table.</Words></span></h1>
            <p className="lede">Name the columns you want and a live open model fills them in. The colors show which words of yours each cell came from.</p>
          </header>

          <div className={s.sheet}>
            <form className={s.left} onSubmit={(e) => { e.preventDefault(); if (on) stop(); else void run(text, columns); }}>
              <p className={s.tries}>{TRIES.map((t) => <button key={t.name} type="button" aria-pressed={t === example} disabled={on} onPointerEnter={() => readAhead(t.text)} onFocus={() => readAhead(t.text)} onClick={() => pick(t)}>{t.name}</button>)}<button type="button" disabled={on} onClick={clear}>Your own</button></p>
              <div className={s.scroll}>
                <div className={s.paper}>
                  <Marks text={text} rows={rows} at={at} />
                  <textarea ref={area} value={text} maxLength={LONGEST} readOnly={on} spellCheck={false} aria-label="The text to make a table of" placeholder="Paste a note, a message, a list" onFocus={(e) => { if (example && matchMedia('(pointer: fine)').matches) e.target.select(); }} onChange={(e) => edit(e.target.value)} />
                </div>
              </div>
              <div className={s.go}>
                <button type="submit" className={s.make} disabled={!on && !can} onPointerEnter={() => { if (!on && can) readAhead(text); }} onFocus={() => { if (!on && can) readAhead(text); }}>{on ? 'Stop' : 'Make the table'}</button>
                {text.length > LONGEST * 0.8 && <span>{(LONGEST - text.length).toLocaleString('en-US')} letters left</span>}
              </div>
            </form>

            <div className={s.right} ref={result}>
              <div className={s.table} onPointerLeave={() => setAt(null)}>
                <table>
                  <thead>
                    <tr>
                      {columns.map((c, i) => (
                        <th key={i} style={{ ...ink(i), '--n': c.length || EXAMPLE[i % 6].length } as CSSProperties} scope="col" onPointerEnter={() => setAt(null)}>
                          <span><input value={c} maxLength={COLUMN} readOnly={on} aria-label={`Name of column ${i + 1}`} placeholder={EXAMPLE[i % 6]} spellCheck={false} autoCapitalize="off" onChange={(e) => rename(i, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && can && !on) void run(text, columns); }} />
                            {columns.length > 1 && !on && <button type="button" className={s.x} aria-label={`Remove the column ${c || i + 1}`} onClick={() => drop(i)}><X /></button>}</span>
                        </th>
                      ))}
                      <th className={s.end}>{columns.length < MOST_COLUMNS && !on && <button type="button" className={s.add} onClick={add}>Add a column</button>}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        {columns.map((_, i) => {
                          const c = r.cells[i], half = on && c === undefined;
                          return (
                            <td key={i} style={ink(i)} data-in={at?.[0] === r.id && at[1] === i ? '' : undefined} onPointerEnter={() => setAt([r.id, i])}>
                              {half ? null : <span key={on ? 'on' : c} data-unsure={c && !on && !r.cuts[i] && !r.mine.includes(i) ? '' : undefined} contentEditable={on ? undefined : 'plaintext-only'} suppressContentEditableWarning role={on ? undefined : 'textbox'} aria-label={on ? undefined : `${head[i]}, row ${r.id + 1}`} spellCheck={false} onFocus={() => setAt([r.id, i])} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} onBlur={(e) => { fix(r.id, i, e.currentTarget.textContent?.trim() ?? ''); setAt(null); }}>{c}</span>}
                            </td>
                          );
                        })}
                        <td className={s.end}>{!on && <button type="button" className={s.x} aria-label={`Remove row ${r.id + 1}`} onPointerEnter={() => setAt([r.id, -1])} onClick={() => { setRows((all) => all.filter((x) => x !== r)); setAt(null); }}><X /></button>}</td>
                      </tr>
                    ))}
                    {!rows.length && [0, 1, 2].map((k) => <tr key={`none${k}`} className={s.none} data-on={on ? '' : undefined} aria-hidden="true">{columns.map((_, i) => <td key={i}><i style={{ width: `${[62, 44, 78, 52, 70][(k * 2 + i * 3) % 5]}%` }} /></td>)}<td /></tr>)}
                  </tbody>
                </table>
              </div>
              <div className={s.foot}>
                <p role="status">{status}{!on && unsure && <span className={s.key}><i data-unsure="">Dotted</i> isn’t in your text like that, so check it</span>}{(phase === 'over' || phase === 'kept') && rows.length > 0 && <a className={s.laps} href="#laps">{size} in {trips} to the seats</a>}</p>
                {rows.length > 0 && !on && <div className={s.take}><button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy for Sheets'}</button><button type="button" onClick={save}>Download CSV</button></div>}
              </div>
            </div>
          </div>

          <section className={s.how} aria-labelledby="how">
            <div>
              <h2 id="how">It only writes the cells</h2>
              <p>A table for a program is full of brackets, quotes and column names. An open model usually writes them one token at a time, and every token is a trip to all its experts.</p>
              <p>Here your columns are a form. What only the form can say is filled in without asking. The rest of a name is read ahead in your own text, and the model just has to agree. {mine ? 'The table you just made' : 'This table'} is {size} long and took {trips}.</p>
            </div>
            <div>
              <p id="laps" className={s.said} role="group" tabIndex={0} aria-label={`The answer behind ${mine ? 'your' : 'the first'} table, token by token`}>{said.tokens.map(([t, how], i) => <span key={i} data-how={how}>{t}</span>)}</p>
              <p className={s.legend}><span data-how="1">asked</span> one trip each <span data-how="2">read ahead</span> and agreed <span data-how="0">the form</span> nobody asked</p>
              <div className={s.race} role="group" aria-label="Twenty-four short messy texts, asked two ways">
                <h3>The same 24 messy texts, asked two ways</h3>
                <p><i style={{ width: '100%' }} /><b>163.3 seconds</b> “Make a JSON list from the text above.” 217 of 238 cells right</p>
                <p data-us=""><i style={{ width: `${(49.6 / 163.3) * 100}%` }} /><b>49.6 seconds</b> The columns as a form. 214 of 238 cells right</p>
              </div>
              <p className={s.small}>Our own texts, one after the other on the live chamber on December 27, 2026. A small test of a small model.</p>
            </div>
          </section>

          <TableCode columns={names.length ? names : [...TRIES[0].columns]} />

          <dl className={s.asked}>
            <div><dt>Can I trust the cells?</dt><dd>Look them over, the dotted ones first. This is a small model. It gets our three invoices right, and in the flat hunt it calls two bedrooms one. Click a cell to put it right before you copy.</dd></div>
            <div><dt>What works best?</dt><dd>About as much as fits in a message: up to ten things in one go, {LONGEST.toLocaleString('en-US')} letters at most. In longer texts it starts putting one thing’s words into another one’s row. If yours is a list already, <Link className="link" href="/sort/">sort it into kinds</Link>.</dd></div>
            <div><dt>Where does my text go?</dt><dd>To the machines that run our public floor, which forget it after ten minutes at most. Leave out passwords and other people’s details. The table itself is put together in your browser.</dd></div>
            <div><dt>Which model is it?</dt><dd>OLMoE, a small open model. Its 1,024 experts sit on six machines of ours, and whoever <Link className="link" href="/seat/">holds seats</Link> checks their work. It stands in for GLM-5.2, which Quorum is built for and which isn’t running here yet.</dd></div>
          </dl>
        </div>
      </main>
      <Footer />
    </>
  );
}

const X = () => <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
