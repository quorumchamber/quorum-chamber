'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import onchain from '@/data/onchain.json';
import { doorTo } from '@/lib/doors';
import { EXPERT_BYTES, RUN, WHOLE_GB } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { NAMES, binOf, board, dial, kindOf, middle, onDial, startOf, tellPace, than, type Board, type Kind } from '@/lib/pace';
import { drawPace } from '@/lib/picture';
import { step } from '@/lib/step';
import { timeIt, type Timed } from '@/lib/timeIt';
import { Calls } from './Calls';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Fast.module.css';

type State = { at: 'idle' | 'error' } | { at: 'work'; done: number } | { at: 'done'; r: Timed };
type Stands = { others: number; slower: number };

const { calls: CALLS } = RUN['5.2'], TRIPS = CALLS / GLM.topK, COUNTED = 'quorum.fast', n = (v: number) => v.toLocaleString('en-US');
/** Fewer than this many aren't a picture of anything yet. */
const ENOUGH = 8, OF_A_KIND = 3;
/** What one core of our MacBook does a second with the kernel for its matrix unit. */
const OUR_CORE = 2279;
/** What each transaction used when a Solana program worked out one of these calls, put in the first place of a block with room. */
const PLACE = 1.4e6, BLOCK = 50e6;
const BLOCKS = onchain.each.reduce((all, cu) => {
  const at = all.findIndex((b) => b.used + cu <= BLOCK && b.places.some((p) => p.left >= cu)), b = all[at], p = b.places.find((q) => q.left >= cu)!;
  b.used += cu; p.left -= cu; p.in.push(cu);
  return all;
}, [0, 1].map(() => ({ used: 0, places: Array.from({ length: 36 }, () => ({ left: PLACE, in: [] as number[] })) })));
const secs = (x: number) => x.toFixed(x < 10 ? 2 : 1);
const short = (x: number) => (x >= 0.095 ? `${secs(x)} seconds` : x < 0.00995 ? `${(x * 1000).toFixed(1)} ms` : `${Math.round(x * 1000)} ms`);

const place = ({ others, slower }: Stands) => (!others ? 'It’s the first one timed here.' : slower === others ? `The fastest of ${n(others + 1)} so far.` : slower ? `Faster than ${n(slower)} of the ${n(others)} timed before it.` : `${n(others)} ${others === 1 ? 'was' : 'were'} timed before it, and ${others === 1 ? 'it was' : 'all of them were'} at least as quick.`);

/** Every computer that was timed, from the quickest to the slowest, with this one in white. */
function Everybody({ b, mine }: { b: Board; mine: number | null }) {
  const [over, setOver] = useState<number | null>(null);
  const used = b.all.flatMap((v, i) => (v ? [i] : [])), from = Math.max(0, Math.min(...used, mine ?? 63, 14) - 2), to = Math.min(63, Math.max(...used, mine ?? 0, 38) + 2), most = Math.max(...b.all, 1), across = to - from + 1;
  const kinds = (Object.entries(b.by) as [Kind, number[]][]).map(([k, bins]) => ({ k, count: bins.reduce((x, y) => x + y, 0), mid: middle(bins) })).filter((x) => x.count >= OF_A_KIND).sort((x, y) => x.mid - y.mid);
  const about = (bin: number) => `${b.all[bin] ? n(b.all[bin]) : 'None'} took about ${short(startOf(bin + 0.5) / 1000)}`;
  return (
    <section className={s.all} aria-labelledby="all">
      <h2 id="all">{n(b.done)} timed so far</h2>
      <p className={s.over} aria-live="off">{over !== null ? about(over) : `Half of them needed less than ${short(middle(b.all) / 1000)}.`}</p>
      <div className={s.bars} role="img" aria-label={`How long ${n(b.done)} computers took. Half of them needed less than ${short(middle(b.all) / 1000)}.`} onPointerLeave={() => setOver(null)}>
        {Array.from({ length: across }, (_, i) => from + i).map((bin) => <span key={bin} onPointerEnter={() => setOver(bin)} onPointerDown={() => setOver(bin)}><i data-mine={bin === mine || undefined} style={{ height: `${(b.all[bin] / most) * 100}%` }} /></span>)}
      </div>
      <div className={s.axis} aria-hidden="true">{[0, 16, 32, 48].filter((bin) => bin >= from && bin <= to).map((bin) => <span key={bin} style={{ left: `${((bin - from) / across) * 100}%` }}>{startOf(bin) / 1000} s</span>)}</div>
      {kinds.length > 1 && <dl className={s.kinds}>{kinds.map(({ k, count, mid }) => <div key={k}><dt>{NAMES[k][1]}</dt><dd>{short(mid / 1000)}</dd><dd>{n(count)} timed</dd></div>)}</dl>}
    </section>
  );
}

/** Times this computer on the expert calls of one word, and shows it next to everybody else's. */
export function Fast() {
  const [st, setSt] = useState<State>({ at: 'idle' }), [clock, setClock] = useState(0), [kind, setKind] = useState<Kind>('other'), [friend, setFriend] = useState<number | null>(null), [b, setB] = useState<Board | null>(null), [stands, setStands] = useState<Stands | null>(null);
  const crew = useRef<Worker[]>([]), turn = useRef(0), test = useRef(false);
  const dismiss = () => { for (const w of crew.current) w.terminate(); crew.current = []; };
  useEffect(() => {
    const q = window.location.search, sent = than(q);
    test.current = new URLSearchParams(q).has('test');
    setKind(kindOf(navigator.userAgent, navigator.maxTouchPoints));
    setFriend(sent);
    if (!test.current) { step(matchMedia('(pointer: coarse)').matches ? 'fast-phone' : 'fast'); if (sent !== null) step('raced'); }
    void board().then(setB);
    return () => { turn.current++; dismiss(); };
  }, []);

  const phone = kind === 'iphone' || kind === 'android', thing = phone ? 'phone' : kind === 'ipad' ? 'iPad' : 'computer';
  const run = async () => {
    const my = ++turn.current, live = () => my === turn.current;
    dismiss();
    setClock(0); setStands(null); setSt({ at: 'work', done: 0 });
    if (!test.current) step('timed');
    try {
      const r = await timeIt(crew.current, live, (done) => setSt({ at: 'work', done }));
      if (!r) return;
      setSt({ at: 'done', r });
      let before = test.current;
      try { before ||= !!localStorage.getItem(COUNTED); } catch { /* A private window may not keep anything. */ }
      // A computer counts once, and only when it worked out what every computer should.
      const so = await tellPace((CALLS / r.rate) * 1000, kind, before || !r.same);
      if (!so || !live()) return;
      setStands(so);
      if (so.counted) try { localStorage.setItem(COUNTED, '1'); } catch { /* The same. */ }
      const now = await board();
      if (now && live()) setB(now);
    } catch {
      if (live()) setSt({ at: 'error' });
    } finally {
      if (live()) dismiss();
    }
  };

  const r = st.at === 'done' ? st.r : null, word = r ? CALLS / r.rate : 0;
  // One word again at the speed that was measured, in real time.
  useEffect(() => {
    if (!word) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setClock(word);
    const from = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(word, (now - from) / 1000);
      setClock(t);
      if (t < word) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [word]);

  const through = !!r && clock >= word, lit = word ? Math.floor((clock / word) * TRIPS + 1e-9) : 0, busy = st.at === 'work' || (!!r && !through);
  const mine = dial(word), keeps = phone ? 64 : 800, own = Math.round((CALLS * keeps) / GLM.seats), device = kind === 'other' ? 'computer' : kind === 'linux' ? 'computer' : NAMES[kind][0];
  const draw = useCallback((c: HTMLCanvasElement, face: string) => { if (word) drawPace(c, { secs: secs(word), thing: device, calls: CALLS }, face); }, [word, device]);
  const versus = useMemo(() => (friend === null ? '' : mine < friend ? `That beats your friend’s ${onDial(friend)}.` : mine === friend ? 'That’s your friend’s time exactly.' : `Your friend’s took ${onDial(friend)}.`), [friend, mine]);

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Your chip</Words></span> <span className="lit"><Words>against GLM-5.2.</Words></span></h1>
            <p className="lede">{friend !== null && <b>Your friend’s took {onDial(friend)} seconds. </b>}GLM-5.2 is an open AI with 744 billion parameters, and every word it writes takes {CALLS} calls to its experts. Press the button and your {thing} works through that many. Nothing to download.</p>
          </header>

          <section className={s.watch} aria-label="Your time">
            <div className={s.row}>
              <p className={s.big} aria-live="off"><b>{secs(clock)}</b><span>{r ? `seconds, on ${r.cores} core${r.cores > 1 ? 's' : ''}` : 'seconds'}</span></p>
              <button type="button" className={`btn ${r && through ? 'btn-ghost' : 'btn-primary'}`} onClick={() => void run()} disabled={busy}>{st.at === 'work' ? (st.done ? 'Timing your cores' : 'Making an expert') : r ? 'Time it again' : `Time my ${thing}`}</button>
            </div>
            <Calls trips={TRIPS} done={lit} strips={1} id="fast-wide" className={s.wide} dark={s.dark} />
            <Calls trips={TRIPS} done={lit} strips={2} id="fast-tall" className={s.tall} dark={s.dark} />
            <div className={s.after} role="status">
              {st.at === 'error' && <p>This browser couldn’t run it. A current Chrome, Edge, Firefox or Safari can.</p>}
              {through && (
                <>
                  <div><h2>{word <= 1 ? 'Fast enough. Not big enough.' : 'Too much for one. Not for all of us.'}</h2><p className={s.place}>{[versus, stands && place(stands)].filter(Boolean).join(' ')}</p>
                    <p className={s.rate}>That’s {n(Math.round(CALLS / word))} calls a second{r.cores > 1 ? `, all ${r.cores} cores together` : ''}. One core of our M4 MacBook does {n(OUR_CORE)} on the chip’s matrix unit, which code on a web page can’t reach.</p></div>
                  <div>
                    <p>All of GLM-5.2 takes {Math.round(WHOLE_GB)} GB, even packed to 4 bits. So Quorum cuts it into {n(GLM.seats)} seats and everybody keeps a few. {n(keeps)} of them fit in {phone ? `${((keeps * EXPERT_BYTES) / 1e9).toFixed(1)} GB` : '16 GB'}, {own} of a word’s {CALLS} calls land there, and your {thing} does those in {short(own / r!.rate)}.</p>
                    <p className={s.go}><Link href="/sit/" className="btn btn-primary">Take a seat in the live model</Link></p>
                  </div>
                </>
              )}
            </div>
          </section>

          {through && (
            <Picture id="picture" className={s.share} draw={draw} name={`glm-5.2-in-${secs(word)}-seconds.png`} url={doorTo('fast', mine)} title="Show them your time" note="Your time and the kind of computer are on the picture, nothing else."
              text={`GLM-5.2 makes ${CALLS} calls to its experts for every word.\n\nMy ${device} got through that many in ${secs(word)} seconds, in a browser tab. How fast is yours? @quorumchamber`}
              label={`${secs(word)} seconds for the experts of one GLM-5.2 word.`}>
              Whoever opens the link sees {onDial(mine)} seconds and has to beat it.
            </Picture>
          )}

          {b && b.done >= ENOUGH && <Everybody b={b} mine={r?.same && through ? binOf(word * 1000) : null} />}

          <section className={s.chain} aria-labelledby="chain">
            <div>
              <h2 id="chain">A Solana program can do it too.</h2>
              <p>We gave one of these calls to a program on our own test chain. It took {onchain.each.length} transactions and {(onchain.units / 1e6).toFixed(1)} million compute units, nearly two of Solana’s blocks, and every byte came out the same.</p>
              <p>A word takes {CALLS} calls, so the thinking belongs on computers like yours. What the chain can do is check. When two computers disagree, a program does over the one row they part at and says who was wrong. <Link href="/cheat/" className="link">Try to cheat it</Link>.</p>
            </div>
            <div className={s.blocks} role="img" aria-label={`Two of Solana’s blocks, nearly filled by the ${onchain.each.length} transactions of one call.`}>
              {BLOCKS.map((b, i) => <div key={i}>{b.places.map((p, j) => <span key={j}>{p.in.filter((cu) => cu > PLACE / 100).map((cu, k) => <i key={k} style={{ width: `${(cu / PLACE) * 100}%` }} />)}</span>)}</div>)}
            </div>
          </section>

          <p className={s.note}>The expert is made up, in the exact shape of a real one at 4 bits, so this isn’t GLM-5.2 answering.{r?.same ? ` Your ${thing} got the same bytes as ours.` : ''} It times the experts and leaves out the part of the model that every word shares. On Quorum a word also crosses the internet {GLM.sparse} times. We count the time and the kind of computer, and nothing about you. <Link className="link" href="/run-glm-5-4/">What fits in yours</Link></p>
        </div>
      </main>
      <Footer />
    </>
  );
}
