'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { doorTo } from '@/lib/doors';
import { drawSix } from '@/lib/picture';
import { READ_BYTES, makeSeat } from '@/lib/real';
import { EMPTY, GLM52, OF, TOP, after, board, finish, layerOf, sign, solve, take, typed, type Board, type Given } from '@/lib/six';
import { step } from '@/lib/step';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { SixCells } from './SixCells';
import { Words } from './Words';
import s from './SixHundred.module.css';

type At = 'idle' | 'read' | 'pack' | 'check' | 'answer' | 'done';
type Did = { print: string; readMs: number; ms: number; first: boolean };

/** `BATCH`: how many a browser takes by itself before it asks again, 3 GB of reading. */
const EVERY_MS = 12_000, BATCH = 40, MINE = 'quorum.600', NAME = 'quorum.600.name', FILES = process.env.NEXT_PUBLIC_GLM_FILES, LAST = GLM52.first + GLM52.layers - 1;
const n = (v: number) => v.toLocaleString('en-US'), mb = (b: number) => (b / 1e6).toFixed(0);
const pause = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const signature = () => { try { return typed(localStorage.getItem(NAME) ?? ''); } catch { return ''; } };
const kept = (): number[] => { try { return (localStorage.getItem(MINE) ?? '').split(' ').filter((v) => /^\d+$/.test(v)).map(Number); } catch { return []; } };

export function SixHundred() {
  const [b, setB] = useState<Board>(EMPTY), [known, setKnown] = useState(false), [at, setAt] = useState<At>('idle'), [given, setGiven] = useState<Given | null>(null), [came, setCame] = useState(0), [did, setDid] = useState<Did | null>(null), [bad, setBad] = useState('');
  const [mine, setMine] = useState<ReadonlySet<number>>(new Set()), [name, setName] = useState(''), [signed, setSigned] = useState<string | null>(null), [shy, setShy] = useState(''), [over, setOver] = useState<number | null>(null), [from, setFrom] = useState<number | null>(null);
  /** How many it has done by itself since somebody told it to keep going. Null when nobody has. */
  const [run, setRun] = useState<number | null>(null), [last, setLast] = useState(false), [hand, setHand] = useState(false), going = useRef(false);
  const crew = useRef<Worker[]>([]), test = useRef(false), turn = useRef(0), along = useRef(false), job = useRef<HTMLElement>(null);
  const dismiss = () => { crew.current.forEach((w) => w.terminate()); crew.current = []; };

  const look = useCallback(async () => { const got = await board(); if (got) { setB(got); setKnown(true); } }, []);
  useEffect(() => {
    test.current = new URLSearchParams(window.location.search).has('test');
    const phone = matchMedia('(pointer: coarse)').matches;
    setHand(phone);
    if (!test.current) step(phone ? 'six-phone' : 'six');
    setMine(new Set(kept()));
    const sent = after(window.location.search);
    setFrom(sent);
    if (sent !== null && !test.current) step('after');
    void look();
    const t = setInterval(() => { if (!document.hidden) void look(); }, EVERY_MS);
    return () => { clearInterval(t); going.current = false; turn.current++; dismiss(); };
  }, [look]);

  const busy = at !== 'idle' && at !== 'done', all = b.done === OF, layer = layerOf(b.cells);
  // Anybody can type a link, so the page only says it when the board does.
  const friend = from !== null && b.cells[from] != null ? from : null;
  const put = async (g: Given, mark: string) => {
    const so = await sign(g.id, mark);
    if (!so?.ok) return so ? 'Those three can’t go on the board. Try others.' : 'The board didn’t answer. Try again.';
    setShy(''); setSigned(so.name);
    setB((v) => ({ ...v, cells: v.cells.map((c, i) => (i === g.at ? so.name : c)) }));
    if (!test.current) { step('signed'); try { localStorage.setItem(NAME, mark); } catch { /* A private window may not keep anything. */ } }
    return '';
  };
  // What happens is brought into view: the steps once they are there, and at the end the place for the initials, which a phone has below its edge.
  useEffect(() => {
    const el = job.current, form = el?.querySelector('form');
    if (!along.current || !el || (at !== 'read' && at !== 'done')) return;
    const box = el.getBoundingClientRect(), high = window.innerHeight;
    if ((box.top >= 90 && box.bottom <= high) || (at === 'done' && (box.top > high || box.bottom < 0))) return;
    const whole = !form || box.height < high - 110;
    (whole ? el : form).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: whole ? 'start' : 'end' });
  }, [at]);
  /** Takes one and answers it. False when it didn't come to that. `follow`: bring what happens into view. */
  const go = async (follow = true): Promise<boolean> => {
    const me = ++turn.current, live = () => me === turn.current;
    setBad(''); setDid(null); setSigned(null); setName(''); setShy(''); setCame(0); setGiven(null); setAt('read');
    if (!test.current) step('expert');
    along.current = follow;
    try {
      const g = await take(test.current);
      if (!live()) return false;
      if (!g) throw new Error('busy');
      setGiven(g);
      const made = await makeSeat(g.seat, (p) => { if (!live()) return; if (p.at === 'read') setCame(p.bytes / READ_BYTES); else if (p.at !== 'find') setAt(p.at); }, crew.current, FILES);
      if (!live()) return false;
      if (!made.same) throw new Error('not the one');
      setAt('answer');
      // One frame, so that the page shows what is going on before the arithmetic starts.
      await new Promise((ok) => setTimeout(ok, 60));
      const said = await solve(g.seat, made.blob, g.asked), so = await finish(g.id, said.print);
      if (!live()) return false;
      if (!so) throw new Error('late');
      if (!so.same) throw new Error('differs');
      setMine((v) => { const w = new Set(v).add(g.at); if (!test.current) try { localStorage.setItem(MINE, [...w].join(' ')); } catch { /* A private window may not keep anything. */ } return w; });
      setDid({ print: said.print, readMs: made.readMs, ms: said.ms, first: so.first });
      setB((v) => ({ ...v, cells: v.cells.map((c, i) => (i === g.at ? c ?? '' : c)), done: test.current ? v.done : so.done }));
      setAt('done');
      if (!test.current) step('solved');
      if (so.done === OF) going.current = false;
      // Whoever signed once signs the next ones too.
      const mark = signature();
      if (so.first && mark) await put(g, mark);
      return true;
    } catch (e) {
      if (!live()) return false;
      const why = (e as Error).message;
      setAt('idle'); setGiven(null);
      setBad(why === 'busy' ? 'The board can’t be reached right now. Try again in a minute.' : why === 'late' ? 'That took more than ten minutes, so somebody else got it. Take another.' : why === 'differs' || why === 'not the one' ? 'What arrived isn’t the published expert, so it can’t answer. Try again.'
        : /could not read|fetch|load/i.test(why) ? 'The model’s files could not be read just now. Check the connection and try again.' : 'This browser couldn’t hold the expert. It needs about 400 MB of free memory.');
      return false;
    } finally { if (live()) dismiss(); }
  };
  const press = () => { if (!busy && !going.current) void go(); };
  const keep = async () => {
    if (busy || going.current) return;
    going.current = true;
    setRun(0); setLast(false);
    if (!test.current) step('going');
    for (let did = 0, missed = 0; going.current && did < BATCH && missed < 3;) {
      if (await go(did === 0)) { setRun(++did); missed = 0; await pause(1200); } else { missed++; if (going.current) await pause(6000); }
    }
    going.current = false;
    setRun(null);
  };
  const leave = async (e: FormEvent) => {
    e.preventDefault();
    if (!given || name.length !== 3) return;
    setShy(await put(given, name));
  };

  const draw = useCallback((c: HTMLCanvasElement, face: string) => { if (given && did) drawSix(c, { cells: b.cells, mine, at: given.at, layer: given.layer, expert: given.expert, name: signed }, face); }, [given, did, signed, mine, b.cells]);
  const most = useMemo(() => { const of = new Map<string, number>(); for (const c of b.cells) if (c) of.set(c, (of.get(c) ?? 0) + 1); return [...of].sort((x, y) => y[1] - x[1]).slice(0, 5); }, [b.cells]);
  const seen = over ?? given?.at ?? null, cell = seen === null ? null : b.cells[seen];
  const says = seen === null || !b.experts ? '' : `Expert ${b.experts[seen]} of layer ${GLM52.first + Math.floor(seen / TOP)}. ${mine.has(seen) ? 'Your browser answered for it' : cell === null ? (seen === given?.at && busy ? 'Yours, on its way' : b.busy.has(seen) ? 'Somebody is loading it now' : 'Nobody has answered for it yet') : cell ? `Answered by ${cell}` : 'Answered by somebody’s browser'}.`;
  const who = given ? `expert ${given.expert} of layer ${given.layer}` : '';
  const line = !known ? 'The board is on its way.' : all ? 'All 600 have been answered for. The word made it.' : !b.done ? 'Nobody has answered yet. The word is waiting at layer 3.' : `${n(b.done)} of 600 answered. The word is at layer ${layer} of ${LAST}.`;

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>One word.</Words></span> <span className="lit"><Words>600 experts.</Words></span></h1>
            <div>
              <p className="lede">{friend !== null && <b>{b.cells[friend] ? `${b.cells[friend]}’s browser` : 'A friend’s browser'} ran expert {b.experts?.[friend]} of layer {GLM52.first + Math.floor(friend / TOP)}. The next one can be yours. </b>}GLM-5.2 is an open AI made of 19,200 experts. To write the next word of one sentence it asked 600 of them. We’re having all 600 answered again, each by somebody’s browser. Take one.</p>
              <div className={s.acts}>
                <button type="button" className="btn btn-primary" onClick={press} disabled={busy || run !== null}>{run !== null ? `${n(run)} done by itself` : busy ? 'Yours is on its way' : at === 'done' ? 'Take another' : all ? 'Answer one again' : 'Take an expert'}</button>
                <span className={s.size}>No wallet, nothing to install. It reads 75 MB, so use wifi.</span>
              </div>
            </div>
          </header>

          <p className={s.said}>A quorum is the minimum number of <b>members</b></p>

          <section ref={job} className={s.job} data-on={at !== 'idle' || undefined} aria-label="Your expert">
            {bad ? <p className={s.bad} role="alert">{bad}</p> : at === 'idle' ? null : (
              <>
                <div>
                  <div role="status"><h2>{at === 'done' ? `Your browser answered for ${who}.` : given ? `You have ${who}.` : 'Finding you one.'}</h2></div>
                  <ol className={s.steps}>
                    <li data-at={at === 'read' ? 'now' : 'done'}>Read it from the model authors’ files<span>{at === 'read' ? `${mb(came * READ_BYTES)} of ${mb(READ_BYTES)} MB` : did ? `${mb(READ_BYTES)} MB in ${(did.readMs / 1000).toFixed(1)} s` : `${mb(READ_BYTES)} MB`}</span></li>
                    <li data-at={at === 'pack' || at === 'check' ? 'now' : at === 'read' ? 'next' : 'done'}>Pack it to 20 MB and check its fingerprint<span>{at === 'answer' || at === 'done' ? 'the published one' : ''}</span></li>
                    <li data-at={at === 'done' ? 'done' : at === 'answer' ? 'now' : 'next'}>Answer what GLM-5.2 asked it<span>{did ? `${did.ms < 10 ? did.ms.toFixed(1) : did.ms.toFixed(0)} ms` : ''}</span></li>
                    <li data-at={at === 'done' ? 'done' : 'next'}>Compare all 12,292 bytes with ours<span>{did ? 'the same' : ''}</span></li>
                  </ol>
                </div>
                {run !== null ? (
                  <div className={s.name}>
                    <b>{n(run)}</b>
                    <span>{run === 1 ? 'expert' : 'experts'} answered{run ? `, ${run * 75 < 1000 ? `${run * 75} MB` : `${(run * 0.0755).toFixed(1)} GB`} read` : ''}. Keep this tab open.</span>
                    <button type="button" className="btn btn-ghost" onClick={() => { going.current = false; setLast(true); }} disabled={last}>{last ? 'Stopping after this one' : 'Stop after this one'}</button>
                  </div>
                ) : at === 'done' && did && (signed ? (
                  <div className={s.name}>
                    <b>{signed}</b>
                    <span>{mine.size > 1 ? `Your browser has answered for ${n(mine.size)} of the 600.` : 'Your initials are on the board.'}{!hand && !all && ' It can go on with the next ones by itself, 75 MB each.'}</span>
                    <div>{!hand && !all && <button type="button" className="btn btn-primary" onClick={() => void keep()}>Keep going</button>}<button type="button" className="btn btn-ghost" onClick={press}>Take another</button></div>
                  </div>
                ) : did.first || test.current ? (
                  <form className={s.sign} onSubmit={(e) => void leave(e)}>
                    <label htmlFor="initials">Leave your initials on it</label>
                    <div>
                      <input id="initials" value={name} onChange={(e) => setName(typed(e.target.value))} placeholder="ABC" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="initials-note" />
                      <button type="submit" className="btn btn-primary" disabled={name.length !== 3}>Sign it</button>
                    </div>
                    <p id="initials-note" role="status">{shy || 'Three letters, for everybody to see.'}</p>
                  </form>
                ) : <p className={s.name}><span>Somebody’s browser was a moment faster with this one. Yours gave the same bytes.</span></p>)}
              </>
            )}
          </section>

          <section className={s.wall} aria-label="The 600 experts">
            <div className={s.top}>
              <h2>{line}</h2>
              <p aria-live="off">{says || 'Each column is a layer. The word passes through all 75, from left to right, and stops at eight experts in each.'}</p>
            </div>
            <SixCells b={b} mine={mine} now={busy && given ? given.at : null} part={came} point={setOver} sent={friend} />
            <p className={s.key}><span><i data-is="in" />Answered by a visitor</span><span><i data-is="mine" />By you</span><span><i data-is="busy" />Being loaded</span><span><i />Open</span></p>
            {most.length > 0 && <p className={s.most}><span>Most so far</span>{most.map(([who, did]) => <span key={who}><b>{who}</b>{n(did)}</span>)}</p>}
          </section>

          {at === 'done' && given && run === null && (
            <Picture id="picture" className={s.share} draw={draw} name={`glm-5.2-layer-${given.layer}-expert-${given.expert}.png`} url={doorTo('600', given.at)} title="Show them yours" note="The more people take one, the further the word gets."
              text={`GLM-5.2 asked 600 of its experts for one word.\n\n${mine.size > 1 ? `My browser has answered for ${n(mine.size)} of them` : `My browser just answered for expert ${given.expert} of layer ${given.layer}`}, right to the byte. Take the next one. @quorumchamber`}
              label={`The 600 experts, with ${who} in white.`}>
              Whoever opens the link gets the next expert on the word’s way.
            </Picture>
          )}

          <div className={s.how}>
            <p>In a model like this, a word visits every layer and each layer picks a few experts to work on it. An expert gets 6,144 numbers and gives 6,144 back. It never needs the rest of the model, so it can sit on anybody’s computer.</p>
            <p>We had this word worked out once, all of it on one rented server, and kept what each expert was asked. Your browser gets the same question and has to come back with the same answer. Nobody is paid here, and the expert leaves when you close the tab.</p>
            <p>GLM-5.2’s seats are open to claim on Solana, held ahead of the floor that will call them. Until then a smaller open model answers on seats, and what a holder’s seat answers is settled in USDC on Solana. <Link className="link" href="/seat/">See how that works</Link></p>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
