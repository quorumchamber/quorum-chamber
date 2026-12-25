'use client';

import Link from 'next/link';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { takeSeat } from '@/lib/ask';
import { brand } from '@/lib/brand';
import type { MoeSeats } from '@/lib/moe';
import { doorTo } from '@/lib/doors';
import { drawSit } from '@/lib/picture';
import type { Dot } from '@/lib/ring';
import { arrived, listen, Page, report, ROOT, work, wish, type Call, type Paragraph, type Room, type Taken } from '@/lib/sit';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { EXPERTS, LAYERS } from '@/lib/which';
import { AtlasRing } from './AtlasRing';
import { Came } from './Came';
import { CopyLine } from './CopyLine';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Sit.module.css';

/** look: the book is read, nobody here works. sit: this browser answers. */
type At = 'look' | 'bring' | 'sit';
type Heard = { page: Page; have: string[]; base: number; shown: number; called: Set<number>; done: Set<number>; due: Call[]; worked: number; same: number; before: { answered: number; same: number } };

const PACE_MS = 250, LATE = 24, NEWS_MS = 6_000, n = (v: number) => v.toLocaleString('en-US');
const blank = (): Heard => ({ page: new Page(), have: [], base: 0, shown: 0, called: new Set(), done: new Set(), due: [], worked: 0, same: 0, before: { answered: 0, same: 0 } });
const any = (set: Set<number>, from: number, to: number) => { for (let i = from; i < to; i++) if (set.has(i)) return true; return false; };

/** One paragraph of the book. It is drawn again only when it grew or one of its words was worked out. */
const Para = memo(function Para({ p, h, hue }: { p: Paragraph; h: Heard; hue: string; size: number; lit: number }) {
  return <p>{p.words.map((w) => <span key={w.from} className={any(h.done, w.from, w.to) ? s.mine : any(h.called, w.from, w.to) ? s.called : undefined} style={any(h.called, w.from, w.to) ? { ['--hue' as string]: hue } : undefined}>{w.text} </span>)}</p>;
});

export function Sit() {
  const [at, setAt] = useState<At>('look'), [seat, setSeat] = useState<Taken | null>(null), [by, setBy] = useState<number | null>(null), [came, setCame] = useState(0), [now, setNow] = useState(0), [room, setRoom] = useState<Room | null>(null), [news, setNews] = useState(''), [wait, setWait] = useState(false), [away, setAway] = useState(''), [, turn] = useState(0), [flash, setFlash] = useState(0), [kept, setKept] = useState<{ words: { text: string; mine: boolean }[]; worked: number; same: number } | null>(null), [copied, setCopied] = useState(false);
  const h = useRef<Heard>(blank()), held = useRef<MoeSeats | null>(null), who = useRef<Taken | null>(null), sitting = useRef(false), stop = useRef<AbortController | null>(null), busy = useRef(false), was = useRef<Room | null>(null), picked = useRef<number | null>(null), book = useRef<HTMLDivElement>(null);

  /** Answers what is due, one after another, and tells the floor. */
  const answer = useCallback(async () => {
    const me = who.current, seats = held.current, b = h.current;
    if (busy.current || !me || !seats || !b.due.length) return;
    busy.current = true;
    try {
      while (b.due.length && who.current === me) {
        const some = b.due.splice(0, 16), got: [number, string][] = [];
        for (const c of some) { const r = await work(seats, me.seat, c); if (r) got.push(r); }
        const so = await report(me.id, got).catch(() => null);
        if (!so) break;
        const right = b.before.same + so.same;
        if (right && !b.same) step('sat');
        b.worked = b.before.answered + so.answered; b.same = right;
        for (const c of some) b.done.add(c[1]);
        setFlash((v) => v + 1);
      }
    } finally { busy.current = false; }
  }, []);

  // The book starts the moment the page opens. A connection that breaks is made again, on the same seat.
  useEffect(() => {
    const asked = wish(window.location.search);
    let gone = false, seatNow = asked.seat, rest = 2_000;
    if (asked.by !== null) { setBy(asked.by); step('beside'); }
    const run = async () => {
      while (!gone) {
        const ac = new AbortController();
        stop.current = ac;
        try {
          await listen(seatNow, {
            seat: (d) => {
              const b = h.current;
              who.current = d; seatNow = d.seat; rest = 2_000;
              b.before = { answered: b.worked, same: b.same }; b.due = [];
              if (!b.have.length || d.from > b.base + b.have.length || d.from < b.base) { const { worked, same, before } = b; h.current = { ...blank(), worked, same, before, base: d.from, shown: d.from }; }
              const c = h.current;
              c.have.splice(d.from - c.base, c.have.length, ...d.words);
              for (; c.shown < c.base + c.have.length; c.shown++) c.page.add(c.shown, c.have[c.shown - c.base]);
              setSeat(d); setNow(d.now); setAway(''); setWait(false);
            },
            read: (d) => {
              const b = h.current;
              if (d.from !== b.base + b.have.length) return;
              b.have.push(...d.words);
              for (const c of d.calls) { b.called.add(d.from + c[1]); b.due.push([c[0], d.from + c[1], c[2]]); }
              // Somebody who only looks can sit down any time, and then does the last few first.
              if (!sitting.current && b.due.length > 12) b.due.splice(0, b.due.length - 12);
              setNow(d.now); setWait(false);
              void answer();
            },
            room: (d) => {
              const say = arrived(was.current, d, who.current?.seat ?? null);
              was.current = d;
              setRoom(d); setNow(d.now);
              if (say) setNews(say);
            },
            wait: () => setWait(true),
          }, ac.signal);
        } catch (e) {
          if (!gone && (e as Error).name !== 'AbortError') setAway(/chair is taken/.test((e as Error).message) ? 'Every guest chair is taken right now. One frees up soon.' : 'The live model can’t be reached right now. Trying again.');
        }
        if (gone) return;
        await new Promise((r) => setTimeout(r, rest));
        rest = Math.min(rest * 2, 30_000);
        while (!gone && !sitting.current && document.hidden) await new Promise((r) => setTimeout(r, 1000));
      }
    };
    void run();
    // Nothing is read to a tab nobody looks at, unless it works.
    const hide = () => { if (document.hidden && !sitting.current) stop.current?.abort(); };
    document.addEventListener('visibilitychange', hide);
    const pace = setInterval(() => {
      const b = h.current, end = b.base + b.have.length;
      if (b.shown >= end) return;
      const to = Math.min(end, b.shown + (end - b.shown > LATE ? end - b.shown - 8 : end - b.shown > 10 ? 2 : 1));
      for (; b.shown < to; b.shown++) b.page.add(b.shown, b.have[b.shown - b.base]);
      turn((v) => v + 1);
    }, PACE_MS);
    return () => { gone = true; stop.current?.abort(); clearInterval(pace); document.removeEventListener('visibilitychange', hide); };
  }, [answer]);

  useEffect(() => {
    if (!news) return;
    const t = setTimeout(() => setNews(''), NEWS_MS);
    return () => clearTimeout(t);
  }, [news]);

  const sitDown = async () => {
    const me = who.current;
    if (!me || at !== 'look') return;
    setAt('bring'); setCame(0); setAway('');
    sitting.current = true;
    step('chair');
    // On a phone the page they are about to color is below the button.
    if (book.current && book.current.getBoundingClientRect().bottom > window.innerHeight) book.current.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    try {
      const [{ loadMoe, browserShelf }, { OLMOE }, { Checkpoint }] = await Promise.all([import('@/lib/moeLoad'), import('@/lib/moe'), import('@/lib/checkpoint')]);
      // A holder's own seat is found where it is kept. A guest leaves nothing behind.
      const r = await fetch('/olmoe.prints');
      if (!r.ok) throw new Error('The list of fingerprints did not load.');
      held.current = await loadMoe(OLMOE, { seats: [me.seat], prints: new Uint8Array(await r.arrayBuffer()), root: ROOT, from: new Checkpoint(OLMOE.files), shelf: { get: browserShelf('olmoe').get, put: async () => {} }, heard: (x) => setCame(x.done / x.of) });
      setAt('sit');
      void answer();
    } catch {
      sitting.current = false;
      setAt('look');
      setAway('The seat didn’t arrive. Its file comes from Hugging Face, so check the connection and try once more.');
    }
  };

  // Somebody who pressed "Take seat" on the front page has said yes already.
  useEffect(() => { picked.current ??= takeSeat(); }, []);
  useEffect(() => {
    if (!seat || at !== 'look' || picked.current !== seat.seat) return;
    picked.current = null;
    void sitDown();
  }, [seat, at]);

  // The words that are on screen, so a picture shows what was just read.
  const keep = () => { const b = h.current; setKept({ words: b.page.tail(44).map((w) => ({ text: w.text, mine: any(b.done, w.from, w.to) })), worked: b.worked, same: b.same }); };
  const enough = at === 'sit' && h.current.same >= 12;
  useEffect(() => { if (enough && !kept) keep(); }, [enough, kept]);

  const id = seat?.seat ?? null, t = id === null ? 0.5 : (id % EXPERTS) / (EXPERTS - 1), hue = spectrumRgba(t, 1);
  const others = useMemo(() => new Set(room?.seats.filter((x) => x !== id)), [room, id]);
  const dot = useMemo<Dot>(() => (i, most) => (i === id ? { r: most * 1.35, color: '#ffffff' } : others.has(i) ? { r: most * 1.2, color: spectrumRgba((i % EXPERTS) / (EXPERTS - 1), 1) } : { r: most * 0.42, color: spectrumRgba((i % EXPERTS) / (EXPERTS - 1), others.size ? 0.34 : 0.5) }), [id, others]);
  const b = h.current, shown = b.shown - b.base;
  let called = 0;
  for (const c of b.called) if (c < b.shown) called++;
  const draw = useCallback((c: HTMLCanvasElement, face: string) => { if (kept && id !== null) drawSit(c, { ...kept, seat: id }, face); }, [kept, id]);
  const link = id === null ? 'https://quorumchamber.com/sit/' : doorTo('sit', id);
  const copy = () => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('passed'); }, () => {});
  const quiet = !!seat && seat.often < 0.03 && called < 3;
  const says = away || (wait ? 'Somebody asked it a question. The book waits for them.' : at === 'bring' ? `Seat ${n(id ?? 0)} is on its way, ${Math.round(came * 100)}%` : news ? news : quiet && seat ? `Seat ${n(seat.seat)} is a quiet one for this book.` : at === 'sit' ? 'You’re in. Your browser worked on the words in color.' : seat ? `The underlined words called seat ${n(seat.seat)}. Sit down and your browser takes them.` : 'Opening the book');

  return (
    <>
      <Came to="sit" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Sit inside</Words> <span className="lit"><Words>an AI.</Words></span></h1>
            <div>
              <p className="lede">{by === null ? 'It’s reading A Christmas Carol out loud right now. Take one of its 1,024 seats, and whenever a word calls that seat your browser works out the answer. No wallet, no tokens, nothing to install.' : `${others.has(by) ? `Your friend is in seat ${n(by)} right now` : `Your friend sat in seat ${n(by)}`}. Here’s one for you: the AI is reading A Christmas Carol, and whenever a word calls your seat your browser works out the answer. No wallet, no tokens, nothing to install.`}</p>
              <div className={s.acts}>
                {at === 'sit' ? <Link href={`/seat/?seat=${id}#claim`} className="btn btn-primary">Keep seat {n(id ?? 0)}</Link> : <button type="button" className="btn btn-primary" onClick={() => void sitDown()} disabled={!seat || at === 'bring'}>{at === 'bring' ? `${Math.round(came * 100)}%` : seat ? `Take seat ${n(seat.seat)}` : 'Finding you a seat'}</button>}
                <span className={s.size}>{at === 'sit' ? 'Hold 1,000 $QRM for it and we pay you for calls like these.' : 'It’s 13 MB, and it leaves when you do.'}</span>
              </div>
            </div>
          </header>
          <div className={s.room}>
            <div ref={book} className={s.book} style={{ ['--hue' as string]: hue }}>
              <p className={s.says} role="status">{says}{quiet && !away && !wait && !news && at !== 'bring' && <> <a className="link" href="/sit/">Take a busier one</a></>}</p>
              <div className={s.text} aria-label={`${seat?.title ?? 'The book'}, as the AI reads it`}>
                {b.page.all.map((p) => <Para key={p.key} p={p} h={b} hue={hue} size={p.words.length + (p.words.at(-1)?.text.length ?? 0) / 100} lit={flash} />)}
              </div>
            </div>
            <aside className={s.side}>
              <div className={s.ring}>
                <AtlasRing rings={LAYERS} per={EXPERTS} seat={id} choose={() => {}} dot={dot} label={id === null ? 'The model’s 1,024 seats as dots.' : `The model’s 1,024 seats as dots, with a line to seat ${id}.${others.size ? ` ${n(others.size)} more have somebody in them.` : ''}`} />
                {id !== null && <p className={s.number} aria-hidden="true">{n(id)}</p>}
              </div>
              <dl className={s.sums}>
                <div><dt>{at === 'sit' ? 'Calls you answered' : 'Calls for this seat'}</dt><dd key={at === 'sit' ? b.worked : called} className="num">{n(at === 'sit' ? b.worked : called)}</dd></div>
                <div><dt>{at === 'sit' ? 'Same as ours, to the byte' : 'Pieces of text read'}</dt><dd className="num">{n(at === 'sit' ? b.same : Math.max(0, shown))}</dd></div>
                {now > 1 && <div><dt>People sitting now</dt><dd className="num">{n(now)}</dd></div>}
                {now > 1 && room && room.seats.length > now && <div><dt>Seats between them</dt><dd className="num">{n(room.seats.length)}</dd></div>}
              </dl>
            </aside>
          </div>
          {kept && (
            <div className={s.share}><Picture id="picture" draw={draw} name={`quorum-seat-${id}-carol.png`} url={link} title="Show them your part of it" note="It shows the last lines the AI read, with your words in color."
              text={`I sat inside an open AI while it read A Christmas Carol.\n\nMy browser worked on the words in color. @quorumchamber`}
              tools={<div className={s.tools}><button type="button" className="btn btn-ghost" onClick={copy}>{copied ? 'Link copied. Send it to them' : 'Copy a link for a friend'}</button><button type="button" className="btn btn-ghost" onClick={keep}>Use the latest lines</button></div>}
              label={`The last lines the AI read. The words seat ${id} worked on are in color.`}>
              Whoever opens your link gets a seat of their own.
            </Picture></div>
          )}
          {brand.npxLive && (
            <div className={s.term}>
              <div>
                <h2>Sit from a terminal</h2>
                <p>Paste this on a computer with Node 22 or newer and press Enter. It takes a seat like this one and shows the book as it works. For eight seats at once, add <code>sit --seats 8</code> to the end.</p>
              </div>
              <CopyLine text={`npx ${brand.npm}`} label="Copy the command" />
            </div>
          )}
          <div className={s.how}>
            <p>An AI like this is made of experts, and each word it reads or writes calls a few of them. Your browser has one, checked against its fingerprint on Solana. When a word calls it, the browser gets 2,048 numbers, does the expert’s arithmetic and sends back a fingerprint of the answer.</p>
            <p>Our own machines answer first, so the reading never waits for you, and yours has to come to the same bytes. You’re only ever sent the book, never what somebody asked.</p>
            <p>The model is OLMoE 7B, small enough to run live today. GLM-5.2 is cut up the same way, into 19,200 seats, and those are what Quorum is for.</p>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
