'use client';

import Link from 'next/link';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import REF from '@/data/reference.json';
import { linkOf, marksOf, MOST, newSeed, postOf, rulerOf, toldFor } from '@/lib/again';
import { brand } from '@/lib/brand';
import { leaveTold } from '@/lib/carry';
import { takeAsk, takeProject, takeText, type Project } from '@/lib/ask';
import { A_PAGE, newSoon, seenHere, takeSoon } from '@/lib/begin';
import { aboutPage, STARTERS } from '@/lib/questions';
import { chat, FLOOR, getStatus, short, usd, verifyVoucher, type DoneEv, type Handlers, type StartEv, type Status, type TokenEv, type VoucherEv } from '@/lib/floor';
import { SEAT_PASS } from '@/lib/friendPass';
import { askingPass } from '@/lib/seatPass';
import { GOT_RIGHT, seatMap, sendHome } from '@/lib/sendHome';
import { spectrumRgba } from '@/lib/spectrum';
import { getSubjects, leaning, leansOn, slug, spoken, subjectHue, type Subjects } from '@/lib/subjects';
import { Asking } from './Asking';
import { Decode } from './Decode';
import { colored, doneBy, hueIn, OwnSeats, useOwnSeats, type Did } from './OwnSeats';
import { LookFirst, LookUp, Read, RestsOn } from './LookUp';
import { Ours } from './Ours';
import { WorkedOut } from './WorkedOut';
import { LineOn, PageAsked, PageBar } from './PageBar';
import { Unsaid } from './Unsaid';
import { Roll } from './Roll';
import { fenced, together } from '@/lib/answer';
import { along, front, isLong, leadFor, NOTHING, pasted, read as readName, sentAbout, typeOn, type Grabbed, type Had, type Typed } from '@/lib/grab';
import { markedToks, marksIn, type Mark } from '@/lib/unsaid';
import { useEarly, type EarlyRead } from '@/lib/readEarly';
import { noteOn, type Note } from '@/lib/notes';
import { withWork, workOut, type Worked } from '@/lib/pencil';
import { pauseAfter, worthBeginning, type Asked, type Soon } from '@/lib/soon';
import { askable, searchFor, wikiFront, withText, type Found } from '@/lib/lookup';
import { useLookFirst, wantsLook } from '@/lib/lookFirst';
import { ofUs } from '@/lib/ofUs';
import { step } from '@/lib/step';
import { wordsOf } from '@/lib/wordtrace';
import { AnswerPicture, type Told } from './AnswerPicture';
import { SecondLook } from './SecondLook';
import s from './RealChamber.module.css';

const LAYERS = 16;
const EXPERTS = 64;
/** An answer that mostly repeats the question, so most of its words can come back together. */
const EDIT = `Add one comment above the loop in this code. Show the full code.

function total(items) {
  let sum = 0;
  for (let i = 0; i < items.length; i++) {
    sum += items[i].price * items[i].count;
  }
  return sum;
}`;

/** Something that happened after the live model was trained. */
const NEWS = 'Which city hosted Expo 2025?';

type Tok = { text: string; e: number[][]; m: number[][]; ms: number; pass?: [number, number]; /** What this tab worked out for it. */ own?: Did };
/** How long a word took, or that it came with others. */
const took = ({ ms, pass }: Tok) => (pass?.[0] ? 'same trip as the word before' : pass && pass[1] > 1 ? `${ms} ms for ${pass[1]} words` : `${ms} ms`);
/** Tokens with something to read in them. An answer of a word or two says nothing about speed. */
const said = (toks: Tok[]) => toks.filter((k) => k.text).length;
type Sent = { messages: { role: 'user' | 'assistant'; content: string }[]; maxTokens: number; temperature?: number; seed: string };
/** Something to read that went along: from Wikipedia, or from a page that was brought here. `keep`: it stays in the talk. */
type Along = Found & { page?: Grabbed; keep?: boolean; stays?: string };
type UserTurn = { role: 'user'; text: string; /** What was looked up for it, sent along with it. */ found?: Along; /** The page it is about. */ about?: Grabbed; /** Looked up before its first answer. */ first?: boolean; /** Asked again with something to read, so no longer part of the talk. */ gone?: boolean; /** What the browser worked out for it. */ work?: Worked };
type BotTurn = { role: 'assistant'; gone?: boolean; toks: Tok[]; queue: number | null; prefillMs: number | null; /** Tokens of the question read so far, of how many. */ read?: [number, number]; /** Tokens of it read before Ask. */ early?: number; /** Tokens of the answer that were there when Ask was pressed. */ ready?: number; done: DoneEv | null; error: string | null; /** Seats left empty for this answer. */ home: number; /** What its dice were thrown from. */ seed: string; /** What was sent for it. */ sent: Sent; /** Seats this tab held for it. */ own: number[]; /** Tokens written so far while the same answer is written once more over the first. */ redo?: number | null; /** Why that stopped. */ stopped?: string; /** The seats that put it before the others in line: the asker's own, or lent by a friend. */ mine?: number; lent?: boolean; /** Written by us, and never sent to the model. */ ours?: Note };
type Turn = UserTurn | BotTurn;
const SEAT = 'How do I take a seat?';
/** The talk has gone somewhere else than Quorum. */
const elsewhere = (turns: readonly Turn[]) => { const last = turns.at(-1); return last?.role === 'assistant' && !last.ours; };
const lastWork = (turns: readonly Turn[]) => turns.filter((t): t is UserTurn => t.role === 'user' && !t.gone).at(-1)?.work;
const sentAs = (q: string, found: Along) => (found.page ? sentAbout(q, found) : withText(q, found));
/** A question this long has a text in it to compare the answer with. */
const PASTED = 600, NONE: readonly Mark[] = [];
type Brought = { marks: readonly Mark[]; answer: string; where: string };
/** What the answer in turn `ti` says that nothing it had to go by has: the parts of a page it was given, what was looked up, or a text in the question. */
function offIn(turns: readonly Turn[], ti: number): Brought | null {
  const t = turns[ti] as BotTurn, u = turns[ti - 1] as UserTurn;
  if (!t.done || t.gone) return null;
  const answer = t.toks.map((k) => k.text).join('');
  if (answer.includes('```')) return null;
  const [given, where] = u.about
    ? [[...turns.slice(0, ti).flatMap((x) => (x.role === 'user' && !x.gone && x.about === u.about && x.found ? [x.found.text] : [])), isLong(u.about) ? '' : u.about.all].join('\n'), isLong(u.about) ? 'in the part it read' : u.about.host ? 'on the page' : 'in your text']
    : u.found ? [u.found.text, 'in what it read'] : u.text.length >= PASTED ? [u.text, 'in the text you gave it'] : [null, ''];
  return given === null ? null : { marks: marksIn(answer, given, u.text), answer, where };
}
/** The longest answer asked for here, in tokens: about a page. The floor keeps it shorter when many ask at once. */
/** The first answer of a talk has nothing before it, so a link can have the model write it again for somebody else. */
function Resend({ q, t }: { q: string; t: BotTurn }) {
  const [copied, setCopied] = useState(false);
  const asked = q.trim();
  const link = useMemo(() => `${brand.site}${linkOf({ q: asked, seed: t.seed, max: MOST, print: t.done!.fingerprint, marks: marksOf(wordsOf(t.toks).map((w) => w.text), rulerOf()), told: toldFor(asked) })}`, [asked, t]);
  const copy = () => {
    void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('linked'); window.setTimeout(() => setCopied(false), 1800); }, () => {});
  };
  return (
    <>
      <button type="button" onClick={copy} title="Whoever opens it sees the model write this answer again, word for word">{copied ? 'Copied' : 'Copy a link that answers it again'}</button>
      <a href={postOf(asked, link)} target="_blank" rel="noopener noreferrer" onClick={() => step('answerpost')} title="Opens X with your question and that link in a post you can still change">Post it on X</a>
    </>
  );
}


/** A question this many tokens long is shown being read. */
const LONG = 128;
/** How far the floor has got with a long question. */
const Reading = ({ read: [got, of] }: { read: [number, number] }) => (
  <div className={s.reading}>
    <p className="note">Reading what you sent, <b className="num">{Math.min(got, of)}</b> of <b className="num">{of}</b> tokens</p>
    <div role="progressbar" aria-label="Tokens read" aria-valuemin={0} aria-valuemax={of} aria-valuenow={Math.min(got, of)}><i style={{ transform: `scaleX(${of ? Math.min(1, got / of) : 0})` }} /></div>
  </div>
);
/** A long text in the box, read before Ask. */
const ReadingAlready = ({ read: { got, of } }: { read: EarlyRead }) => (
  <div className={`${s.reading} ${s.already}`} role="status">
    <p className="note">{got < of ? <>Reading it already, <b className="num">{got}</b> of <b className="num">{of}</b> tokens</> : <><b>It has read this.</b> Add your question, or just press Ask</>}</p>
    <div aria-hidden="true"><i style={{ transform: `scaleX(${of ? Math.min(1, got / of) : 0})` }} /></div>
  </div>
);
/** What somebody asked. A pasted page shows its first lines and its last. */
function Said({ text }: { text: string }) {
  const [all, setAll] = useState(false), long = text.length > 700;
  if (!long || all) return <p>{text}</p>;
  return <><p>{text.slice(0, text.lastIndexOf(' ', 260))} …</p><p>… {text.slice(text.indexOf(' ', text.length - 160) + 1)}</p><button type="button" className={s.allOf} onClick={() => setAll(true)}>Show the whole page</button></>;
}

type Lane = { calls: number; vouchers: number; verified: number; noCrypto: boolean; last: VoucherEv | null };
type Pin = { turn: number; tok: number } | null;
type Replay = { seed: string; text: string; done: DoneEv | null; error: string | null; running: boolean };

const bandOf = (e: number, n: number) => {
  for (let i = n - 1; i >= 0; i--) if (e >= Math.floor((i * EXPERTS) / n)) return i;
  return 0;
};
const hueT = (i: number, n: number) => (n <= 1 ? 0.5 : i / (n - 1));
const seatsOf = (t: Tok) => t.e.flatMap((row, l) => row.map((e) => l * EXPERTS + e));
/** How often each seat was called for these words. */
const callsOf = (toks: Tok[]) => {
  const calls = new Array<number>(LAYERS * EXPERTS).fill(0);
  for (const k of toks) for (const seat of seatsOf(k)) calls[seat]++;
  return calls;
};
/** "leaned toward medicine, 4.5× the usual", when one subject stands clear. */
const Leaned = memo(function Leaned({ toks, is }: { toks: Tok[]; is: Subjects }) {
  const l = leansOn(is, callsOf(toks));
  if (!l) return null;
  const name = is.names[l.subject];
  return <Link href={`/atlas/#live/${slug(name)}`} title={`${Math.round(l.share * 100)}% of the calls went to seats the model calls most for ${spoken(name)}`}><i className={s.lean} style={{ background: subjectHue(l.subject) }} />leaned toward {spoken(name)}, {l.lift.toFixed(1)}× the usual</Link>;
});
/** Show **bold** the way the model meant it, across token boundaries, without changing which token is which. */
function boldParts(texts: string[]): { text: string; bold: boolean }[][] {
  let on = false;
  return texts.map((t) =>
    t.split('**').flatMap((part, k) => {
      if (k > 0) on = !on;
      return part ? [{ text: part, bold: on }] : [];
    }),
  );
}
/** An answer's tokens, each a thing to point at. Words that came back from one trip to the seats share a tint. */
function Answer({ toks, own, redo, pinned, marks, onPin }: { toks: Tok[]; own: number[]; redo: number | null; pinned: number | null; marks: readonly Mark[]; onPin: ((tok: number | null) => void) | null }) {
  // With seats of this tab at work the color says which words were theirs, so the tint of words that came together steps back.
  const texts = toks.map((k) => k.text), bold = boldParts(texts), kind = fenced(texts), trip = together(toks), mine = own.length ? doneBy(toks).by : null, off = marks.length ? markedToks(texts, marks) : null;
  return toks.map((_, i) => (
    <span
      key={i}
      className={[pinned === i ? s.tokPin : s.tok, mine || trip[i] === null ? '' : trip[i]! % 2 ? s.withB : s.withA, redo !== null && i >= redo ? s.later : mine ? s.rest : '', kind[i] === 'code' ? s.code : kind[i] === 'fence' ? s.fence : ''].join(' ')}
      style={mine && mine[i] !== null ? { color: hueIn(own, mine[i]!) } : undefined}
      onMouseEnter={() => onPin?.(i)}
      onMouseLeave={() => onPin?.(null)}
      onClick={() => onPin?.(i)}
    >
      {off?.[i] && bold[i].length ? <Off parts={bold[i]} /> : <Parts parts={kind[i] === 'code' ? [{ text: texts[i], bold: false }] : bold[i]} />}
    </span>
  ));
}
const Parts = ({ parts }: { parts: { text: string; bold: boolean }[] }) => (
  <>{parts.map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : <span key={i}>{p.text}</span>))}</>
);

/** A word with a mark under it, and none under the space before it. */
function Off({ parts: [first, ...rest] }: { parts: { text: string; bold: boolean }[] }) {
  const word = first.text.trimStart();
  return <>{first.text.slice(0, first.text.length - word.length)}<span className={s.off}><Parts parts={[{ ...first, text: word }, ...rest]} /></span></>;
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type MapState = { n: number; heat: Float32Array; recent: { seats: number[]; at: number }[]; pinned: number[] | null; audit: Set<number>; home: Uint8Array | null };

function drawMap(c: HTMLCanvasElement, st: MapState, now: number): boolean {
  const rect = c.getBoundingClientRect();
  if (!rect.width) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = rect.width, H = rect.height;
  if (c.width !== Math.round(W * dpr)) c.width = Math.round(W * dpr);
  if (c.height !== Math.round(H * dpr)) c.height = Math.round(H * dpr);
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const left = 26, top = 26;
  const cw = (W - left) / EXPERTS, ch = (H - top) / LAYERS;
  const gap = cw > 6 ? 1 : 0.5;
  const n = Math.max(1, st.n);

  g.font = `10px ${getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'ui-monospace'}, monospace`;
  g.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const lo = Math.floor((i * EXPERTS) / n), hi = Math.floor(((i + 1) * EXPERTS) / n);
    const x0 = left + lo * cw, x1 = left + hi * cw;
    g.fillStyle = spectrumRgba(hueT(i, n), 0.9);
    g.fillRect(x0 + gap, top - 7, x1 - x0 - gap * 2, 2);
    g.fillStyle = 'rgba(167,177,192,0.9)';
    g.textAlign = 'left';
    if (x1 - x0 > 40) g.fillText(`seat-${i + 1}`, x0 + gap, top - 16);
  }
  g.textAlign = 'right';
  for (let l = 0; l < LAYERS; l++) {
    if (ch < 10 && l % 3 !== 0 && l !== LAYERS - 1) continue;
    g.fillStyle = 'rgba(123,133,150,0.85)';
    g.fillText(String(l + 1), left - 8, top + l * ch + ch / 2);
  }

  let max = 0;
  for (let i = 0; i < st.heat.length; i++) if (st.heat[i] > max) max = st.heat[i];
  const bright = new Float32Array(LAYERS * EXPERTS);
  let animating = false;
  if (st.pinned) for (const seat of st.pinned) bright[seat] = 1;
  else {
    const still = reduced();
    st.recent.forEach((r, k) => {
      const age = now - r.at;
      const last = k === st.recent.length - 1;
      const a = still ? (last ? 1 : 0) : last ? Math.max(0.62, 1 - (age / 700) * 0.38) : Math.max(0, 0.62 * (1 - age / 900));
      if (!still && (last ? age < 700 : a > 0)) animating = true;
      for (const seat of r.seats) bright[seat] = Math.max(bright[seat], a);
    });
  }

  for (let l = 0; l < LAYERS; l++) {
    for (let e = 0; e < EXPERTS; e++) {
      const seat = l * EXPERTS + e;
      const t = hueT(bandOf(e, n), n);
      const x = left + e * cw + gap / 2, y = top + l * ch + gap / 2;
      const w = cw - gap, h = ch - gap;
      const heat = max ? Math.sqrt(st.heat[seat] / max) : 0;
      if (st.home?.[seat]) {
        g.strokeStyle = 'rgba(206, 224, 255, 0.13)';
        g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        continue;
      }
      g.fillStyle = spectrumRgba(t, (st.home ? 0.26 : 0.07) + 0.38 * heat * (st.pinned ? 0.6 : 1));
      g.fillRect(x, y, w, h);
      const b = bright[seat];
      if (b > 0) {
        g.fillStyle = spectrumRgba(t, b);
        g.fillRect(x, y, w, h);
        if (b > 0.9 && w > 4) {
          g.fillStyle = `rgba(255,255,255,${0.55 * b})`;
          g.fillRect(x + w * 0.3, y + h * 0.3, w * 0.4, h * 0.4);
        }
      }
      if (st.audit.has(seat)) {
        g.fillStyle = 'rgba(237,241,247,0.85)';
        const d = Math.max(1.5, Math.min(w, h) * 0.22);
        g.fillRect(x + w / 2 - d / 2, y + h - d - 1, d, d);
      }
    }
  }
  return animating;
}

/** Where to scroll to for the newest answer: its first line, or the end if everything after that line fits. */
const begins = (el: HTMLElement) => { const all = el.querySelectorAll<HTMLElement>('[data-turn]'), end = all[all.length - 1], from = all[all.length - 2];
  // An answer from memory stays in sight above the one after reading, if both fit.
  const last = from?.dataset.gone !== undefined && end.getBoundingClientRect().top - from.getBoundingClientRect().top < el.clientHeight * 0.5 ? from : end;
  return last ? Math.min(el.scrollHeight - el.clientHeight, last.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 14) : el.scrollHeight; };

export function RealChamber() {
  const [status, setStatus] = useState<Status | null>(null);
  const [down, setDown] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [running, setRunning] = useState(false);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [start, setStart] = useState<StartEv | null>(null);
  const [audit, setAudit] = useState<[number, number]>([0, 0]);
  const [pin, setPin] = useState<Pin>(null);
  const [live, setLive] = useState<{ tok: Tok; i: number } | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [is, setIs] = useState<Subjects | null>(null);
  const [share, setShare] = useState(0);
  useEffect(() => { getSubjects().then(setIs, () => {}); }, []);
  const abort = useRef<AbortController | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const map = useRef<MapState>({ n: 6, heat: new Float32Array(LAYERS * EXPERTS), recent: [], pinned: null, audit: new Set(), home: null });
  const raf = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const brought = useRef('');
  const own = useOwnSeats();

  const paint = useCallback(() => {
    cancelAnimationFrame(raf.current);
    const frame = (now: number) => {
      const c = cv.current;
      if (c && drawMap(c, map.current, now)) raf.current = requestAnimationFrame(frame);
    };
    raf.current = requestAnimationFrame(frame);
  }, []);

  const known = useCallback((st: Status) => {
    setStatus(st);
    setDown(null);
    map.current.n = st.machines.length || 6;
    map.current.audit = new Set(st.audit.seats);
    paint();
  }, [paint]);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const st = await getStatus(AbortSignal.timeout(15_000));
        if (!stop) known(st);
      } catch (e) {
        if (!stop) setDown((e as Error).message);
      }
    };
    tick();
    const id = setInterval(() => !document.hidden && !abort.current && tick(), 6000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [known]);

  useEffect(() => {
    const ro = new ResizeObserver(() => paint());
    if (cv.current) ro.observe(cv.current);
    return () => ro.disconnect();
  }, [paint]);

  // Down to the newest word while it is written. When it is finished, back to where it begins if it no longer fits with what comes under it.
  const box = useRef<HTMLTextAreaElement>(null), wrote = useRef(false), again = useRef(false);
  useEffect(() => {
    const el = scroller.current, last = turns.at(-1);
    if (el && last?.role === 'assistant' && last.ours) { el.scrollTop = begins(el); return; }
    // Written once more, an answer stays where it is, so that its words can be seen getting their color.
    if (el && (running || wrote.current) && !again.current) el.scrollTop = running ? el.scrollHeight : begins(el);
    wrote.current = running;
  }, [turns, running]);

  const pinned = pin && turns[pin.turn]?.role === 'assistant' ? (turns[pin.turn] as BotTurn).toks[pin.tok] ?? null : null;
  useEffect(() => {
    map.current.pinned = pinned ? seatsOf(pinned) : null;
    paint();
  }, [pinned, paint]);

  const run = useCallback(
    /** `begun`: listens to an answer that was begun before Ask. */
    async (body: Parameters<typeof chat>[0], sink: { tok: (t: Tok, ev: TokenEv) => void; meta: (patch: Partial<BotTurn>) => void; done: (d: DoneEv) => void; error: (m: string) => void }, begun?: (on: Handlers, signal: AbortSignal) => Promise<void>) => {
      const ac = new AbortController();
      abort.current = ac;
      setRunning(true);
      setPin(null);
      setAudit([0, 0]);
      // What was read of it before Ask stays lit.
      if (!body.early) map.current.heat = new Float32Array(LAYERS * EXPERTS);
      map.current.recent = [];
      paint();
      step('ask');
      let got = 0, of = 0;
      const pass = body.proof || begun ? undefined : await askingPass(), lent = !!pass?.startsWith(SEAT_PASS);
      try {
        await (begun ?? ((on, signal) => chat(body, on, signal, pass)))(
          {
            queue: (d) => sink.meta({ queue: d.position }),
            start: (d) => {
              setStart(d);
              map.current.n = d.machines.length;
              setLanes(d.machines.map(() => ({ calls: 0, vouchers: 0, verified: 0, noCrypto: false, last: null })));
              sink.meta({ queue: null, mine: d.seats, lent, early: d.early, read: [got = 0, (of = d.promptTokens - (d.reused ?? 0))] });
            },
            prefill: (d) => {
              d.heat.forEach((h, i) => (map.current.heat[i] += h));
              sink.meta({ prefillMs: d.ms, read: [(got += d.tokens), of] });
              paint();
            },
            token: (d) => {
              const t: Tok = { text: d.text, e: d.e, m: d.m, ms: d.ms, pass: d.pass };
              const seats = seatsOf(t);
              for (const seat of seats) map.current.heat[seat] += 1;
              map.current.recent = [...map.current.recent.slice(-5), { seats, at: performance.now() }];
              setLive({ tok: t, i: d.i });
              setAudit(d.a);
              setLanes((ls) => ls.map((l, i) => ({ ...l, calls: d.c[i] ?? l.calls })));
              sink.tok(t, d);
              paint();
            },
            voucher: (v) => {
              setLanes((ls) => ls.map((l, i) => (i === v.m ? { ...l, vouchers: l.vouchers + 1, last: v } : l)));
              verifyVoucher(v).then((ok) =>
                setLanes((ls) => ls.map((l, i) => (i === v.m ? { ...l, verified: l.verified + (ok ? 1 : 0), noCrypto: l.noCrypto || ok === null } : l))),
              );
            },
            done: (d) => {
              sink.done(d);
              window.dispatchEvent(new Event('quorum-answered'));
              getStatus().then(setStatus).catch(() => {});
            },
            error: (d) => {
              sink.error(d.message);
              getStatus().then(setStatus).catch(() => {});
            },
          },
          ac.signal,
        );
      } catch (e) {
        if ((e as Error).name !== 'AbortError') sink.error((e as Error).message);
      } finally {
        abort.current = null;
        setRunning(false);
      }
    },
    [paint],
  );

  /** The talk up to here, the way it goes with the next question. `other`: that one brings its own text. */
  const soFar = (of: Turn[] = turns, other = false) => of
    .filter((t) => !t.gone)
    // What was looked up goes along once more only for the question right after it. A part of a page doesn't when another one takes its place; how the page begins stays.
    .map((t, i, all) => (t.role === 'user' ? { role: 'user' as const, content: t.found && (t.found.keep || (i >= all.length - 2 && !other)) ? sentAs(t.text, t.found) : t.found?.stays ? sentAs(t.text, { ...t.found, text: t.found.stays }) : withWork(t.text, t.work ?? null) } : { role: 'assistant' as const, content: t.ours?.says ?? t.toks.map((x) => x.text).join('') }))
    .filter((m) => m.content)
    .slice(-20);
  const home = () => map.current.home;
  // A page that was brought here is read as soon as it lands, up to where the question goes. While a question about it is typed, the part it is about is looked out and read instead.
  const [page, setPage] = useState<Grabbed | null>(null), [kept, setKept] = useState(false), gave = page ? turns.flatMap((t) => (t.role === 'user' && !t.gone && t.found && t.about === page ? [t.found] : [])) : [], had: Had = gave.some((f) => f.keep) ? 'all' : gave.some((f) => f.stays) ? 'start' : '';
  const [typed, setTyped] = useState<Typed>(NOTHING), talked = turns.length > 0, on = useMemo(() => (page ? leadFor(page, typed, had, talked) : null), [page, typed, had, talked]);
  useEffect(() => {
    if (!page) return setTyped(NOTHING);
    setTyped((was) => typeOn(page, was, draft, false));
    const t = setTimeout(() => setTyped((was) => typeOn(page, was, draft, true)), pauseAfter(draft));
    return () => clearTimeout(t);
  }, [draft, page]);
  // With the switch on, what Wikipedia has on a question is read while the question is still in the box.
  const wiki = useLookFirst(draft, !page && !running && !share && status?.phase === 'ready', turns.filter((t): t is UserTurn => t.role === 'user' && !t.gone).at(-1)?.text), [waiting, setWaiting] = useState(false);
  const lead = on ? on.lead : wiki.found ? wikiFront(wiki.found) : undefined;
  /** What came with a question about a project. It was begun on the page it was asked on, so nothing is read here before it has gone. */
  const handed = useRef<Pick<Project, 'found' | 'early'> | null>(null);
  const ahead = useEarly(page && !typed.rested ? '' : draft, !!status?.early && status.phase === 'ready' && !running && !share && !handed.current, A_PAGE, () => soFar(turns, page ? typed.one || !typed.rested || !typed.typed : !!wiki.found), (d, first) => {
    // Going over the talk once more is no news to anybody, and the answer above keeps its colors.
    if (page && !on?.found) return;
    if (first) { map.current.heat = new Float32Array(LAYERS * EXPERTS); map.current.recent = []; setPin(null); }
    d.heat?.forEach((h, i) => (map.current.heat[i] += h));
    paint();
  }, lead);

  // A short question is begun on while it's still in the box, or under the pointer, if nobody else is asking.
  const soon = useRef<Soon | null>(null), pause = useRef<ReturnType<typeof setTimeout>>(undefined), [begun, setBegun] = useState(false);
  const mayBegin = !!status?.soon && status.phase === 'ready' && !running && !share && !own.seats.length && !own.coming;
  const wants = (q: string, temperature?: number, found?: Along): Omit<Asked, 'seed'> => { const work = found || page ? null : workOut(q, undefined, lastWork(turns)); return { messages: [...soFar(turns, !!found && !found.keep), { role: 'user', content: found ? sentAs(q.trim(), found) : withWork(q.trim(), work) }], maxTokens: A_PAGE, temperature: work ? 0 : temperature }; };
  // The pointer may come to rest on a question of this page with the press that brought one from the front page. That one stays.
  const leave = () => { if (brought.current) return; clearTimeout(pause.current); soon.current?.drop(); setBegun(false); };
  const begin = (q: string, after: number, temperature?: number) => {
    leave();
    // With something to read, once all that goes in front of the question has been read.
    const looks = !page && wiki.on && wantsLook(q), found: Along | undefined = page ? along(page, typeOn(page, typed, q, true), had) ?? undefined : looks ? wiki.has(q) ?? undefined : undefined, early = found && ahead.ready && lead === (found.page ? front(found) : wikiFront(found)) ? ahead.name() : '';
    if (looks && wiki.has(q) === undefined) return;
    if (!page && noteOn(q, elsewhere(turns))) return;
    if (found) temperature = 0;
    if (!mayBegin || brought.current || (found && !early)) return;
    pause.current = setTimeout(async () => {
      // Whoever has a seat goes first with every question, and it counts for the seat, so it waits for Ask.
      if (await askingPass()) return;
      soon.current ??= newSoon();
      soon.current.begin({ ...wants(q, temperature, found), seed: newSeed(), ...(early && { early }) }, () => setBegun(true));
    }, after);
  };
  useEffect(() => {
    // One brought from the front page may have been begun there.
    if (brought.current) return;
    // Before the words of a question about a page say what it is after, there is nothing to begin on.
    if (worthBeginning(draft) && (!page || typed.one || /[?!.]\s*$/.test(draft))) begin(draft, (page && typed.rested && typed.typed === draft) || (wiki.found && ahead.ready) ? 0 : pauseAfter(draft), page ? 0 : undefined); else leave();
    return () => clearTimeout(pause.current);
  }, [draft, mayBegin, page, lead, ahead.ready, wiki.on, wiki.none]);
  useEffect(() => () => soon.current?.drop(), []);
  /** A question to press: begun as soon as the pointer rests on it, or a finger is down. */
  const nearly = (q: string, temperature?: number) => ({
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') begin(q, 60, temperature); },
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType !== 'mouse') begin(q, 0, temperature); },
    onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') { if (worthBeginning(draft)) begin(draft, 60, page ? 0 : undefined); else leave(); } },
    onClick: () => void askIt(q, temperature),
  });

  /** `found`: something to read along with it. `instead`: the last question once more, now with that. `about`: the page it is about. */
  const ask = (text: string, temperature?: number, found?: Along, instead = !!found, about?: Grabbed) => {
    const q = text.trim();
    if (!q || running || own.coming) return;
    if (q.length >= 800 && !about && !q.startsWith('Here is a page from a book.')) step('pasted');
    const ours = found || about ? null : noteOn(q, elsewhere(turns));
    if (ours) {
      step('askedus');
      leave();
      ahead.taken();
      setTurns((ts) => [...ts, { role: 'user', text: q }, { role: 'assistant', toks: [], queue: null, prefillMs: null, done: null, error: null, home: 0, seed: '', sent: { messages: [], maxTokens: 0, seed: '' }, own: [], ours }]);
      return setDraft('');
    }
    const work = found || about ? null : workOut(q, undefined, lastWork(turns));
    if (work) { step('worked'); temperature = 0; }
    const history = soFar(instead ? turns.slice(0, -2) : turns, !!found && !found.keep && !instead), read = instead ? undefined : ahead.taken() ?? handed.current?.early, early = home() ? undefined : read;
    handed.current = null;
    clearTimeout(pause.current);
    const at = turns.length + 1, gone = home(), mine = gone || !status?.own ? [] : own.seats, had = gone || mine.length || instead || (!about && !found && early) ? null : soon.current?.take(wants(q, temperature, found)), seed = had?.seed ?? newSeed();
    if (!had) soon.current?.drop();
    setBegun(false);
    const sent: Sent = { messages: [...history, { role: 'user', content: found ? sentAs(q, found) : withWork(q, work) }], maxTokens: A_PAGE, temperature, seed };
    setTurns((ts) => [...(instead ? ts.map((t, i) => (i >= ts.length - 2 ? { ...t, gone: true } : t)) : ts), { role: 'user', text: q, found, about, first: !!found && !about && !instead, work: work ?? undefined }, { role: 'assistant', toks: [], queue: null, prefillMs: null, done: null, error: null, home: gone ? gone.reduce((a, b) => a + b, 0) : 0, seed, sent, own: mine, ready: had?.words }]);
    if (!instead) setDraft('');
    const patch = (p: Partial<BotTurn>) => setTurns((ts) => ts.map((t, i) => (i === at && t.role === 'assistant' ? { ...t, ...p } : t)));
    run(
      { ...sent, ...(gone ? { empty: seatMap(gone) } : {}), ...(mine.length ? { own: mine } : {}), ...(early && { early }) },
      {
        tok: (t, ev) => { setTurns((ts) => ts.map((x, i) => (i === at && x.role === 'assistant' ? { ...x, toks: [...x.toks, t] } : x))); void worked(at, ev); },
        meta: patch,
        done: (d) => patch({ done: d }),
        error: (m) => patch({ error: m }),
      },
      had?.listen,
    );
  };

  /** A question from the box, or from the page's own three. */
  const latest = useRef(ask);
  latest.current = ask;
  const askIt = async (q: string, temperature?: number) => {
    if (!q.trim() || running || waiting) return;
    if (!page) {
      if (!wiki.on || !wantsLook(q) || own.coming) return ask(q, temperature);
      setWaiting(true);
      const found = await wiki.get(q);
      setWaiting(false);
      if (!found) return latest.current(q, temperature);
      step('lookedup');
      return latest.current(q, 0, found, false);
    }
    step(page.host ? 'grabask' : 'pasted');
    ask(q, 0, along(page, typeOn(page, typed, q, true), had) ?? undefined, false, page);
  };

  const handPage = async () => {
    const book = await fetch('/carol.txt').then((t) => (t.ok ? t.text() : ''), () => '');
    if (book) { step('handed'); ask(aboutPage(book), 0); }
  };

  /** This tab does its part of a token, and the word gets its color. */
  const worked = async (at: number, ev: TokenEv) => {
    const did = ev.own?.length ? await own.answer(ev.own) : null;
    if (did) setTurns((ts) => ts.map((x, i) => (i === at && x.role === 'assistant' ? { ...x, toks: x.toks.map((k, j) => (j === ev.i - 1 ? { ...k, own: did } : k)) } : x)));
  };

  /** Puts a seat in this tab and has the same answer written once more over the first, with the same dice. */
  const takeOwn = async (at: number, seat: number) => {
    const t = turns[at];
    if (running || t?.role !== 'assistant') return;
    step('own');
    const seats = await own.take(seat);
    if (!seats) return;
    const patch = (p: (t: BotTurn) => Partial<BotTurn>) => setTurns((ts) => ts.map((x, i) => (i === at && x.role === 'assistant' ? { ...x, ...p(x) } : x)));
    patch(() => ({ own: seats, redo: 0, stopped: '' }));
    again.current = true;
    const box = scroller.current, top = box?.querySelector<HTMLElement>(`[data-turn='${at}']`);
    // The first words have to be in sight, in the chat and on the page. The bar at the top covers 72 pixels.
    const y = top?.getBoundingClientRect().top ?? 0;
    if (box && top && (y < Math.max(72, box.getBoundingClientRect().top) || y > window.innerHeight * 0.6)) top.scrollIntoView({ block: 'start', behavior: 'instant' });
    const going = run(
      { ...t.sent, own: seats },
      {
        tok: (k, ev) => { patch((x) => ({ redo: ev.i, toks: [...x.toks.slice(0, ev.i - 1), k, ...x.toks.slice(ev.i)] })); void worked(at, ev); },
        meta: ({ queue }) => { if (queue !== undefined) patch(() => ({ queue })); },
        done: (d) => patch((x) => ({ done: d, toks: x.toks.slice(0, x.redo ?? undefined) })),
        error: (m) => patch(() => ({ stopped: m })),
      },
    );
    own.sat();
    await going;
    patch(() => ({ redo: null, queue: null }));
    again.current = false;
    requestAnimationFrame(() => box?.scrollTo({ top: begins(box), behavior: reduced() ? 'auto' : 'smooth' }));
  };

  const empty = (to: number) => {
    map.current.home = to ? sendHome(LAYERS, EXPERTS, to) : null;
    map.current.heat = new Float32Array(LAYERS * EXPERTS);
    map.current.recent = [];
    setShare(to);
    setPin(null);
    paint();
  };

  // The button of /page/ opens this with the words of the page it was pressed on.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('page')) return;
    const got = readName(window.name), quiet = new URLSearchParams(location.search).has('test');
    window.name = '';
    history.replaceState(history.state, '', `/live/${quiet ? '?test' : ''}`);
    if (got) { setPage(got); step('grabbed'); } else setKept(true);
    grid.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
    if (matchMedia('(pointer: fine)').matches) box.current?.focus({ preventScroll: true });
  }, []);

  /** A long text that came on its own is read right away, and the box stays free for the question. */
  const bring = ({ page: g, q }: NonNullable<ReturnType<typeof pasted>>) => { setPage(g); if (q) setDraft(q); step('pastein'); };
  // The README and documents of a project, with a question about it right behind.
  useEffect(() => { const p = takeProject(); if (p) { handed.current = p; setPage(p.page); } }, []);
  // One that was pasted on the front page.
  useEffect(() => {
    const text = takeText();
    if (!text) return;
    const got = pasted(text);
    if (got) bring(got); else setDraft(text);
    grid.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
    if (matchMedia('(pointer: fine)').matches) box.current?.focus({ preventScroll: true });
  }, []);

  // A question brought from the front page is asked as soon as the chamber can take it, unless it is changed first.
  useEffect(() => {
    const q = takeAsk();
    if (!q) return;
    const from = takeSoon();
    brought.current = q; soon.current = from?.soon ?? null; setDraft(q);
    const seen = from?.status ?? (handed.current ? seenHere() : null);
    if (seen) known(seen);
  }, []);
  useEffect(() => {
    if (status?.phase !== 'ready' || !brought.current) return;
    const q = brought.current;
    brought.current = '';
    if (page && handed.current?.found) { step('grabask'); ask(q, 0, handed.current.found, false, page); } else if (page) void askIt(q); else ask(q);
    grid.current?.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  }, [status?.phase]);

  const rerun = (seed: string) => {
    if (running) return;
    setReplay({ seed, text: '', done: null, error: null, running: true });
    run(
      { proof: seed },
      {
        tok: (t) => setReplay((r) => (r ? { ...r, text: r.text + t.text } : r)),
        meta: () => {},
        done: (d) => setReplay((r) => (r ? { ...r, done: d, running: false } : r)),
        error: (m) => setReplay((r) => (r ? { ...r, error: m, running: false } : r)),
      },
    ).then(() => setReplay((r) => (r ? { ...r, running: false } : r)));
  };

  const cut = (seed: string) => {
    const r = REF.runs.find((x) => x.seed === seed);
    return !!r && r.tokens.length >= r.maxNew;
  };
  const ready = status?.phase === 'ready';
  const machines = status?.machines ?? [];
  const n = start?.machines.length ?? (machines.length || 6);
  const shown = pinned ? { tok: pinned, i: pin!.tok + 1 } : live;
  const rows = machines.length ? machines : Array.from({ length: 6 }, (_, i) => ({ index: i, label: `seat-${i + 1}`, seats: 0, paidMicro: '0', avgMs: null as number | null, node: '', bad: null }));
  /** The last answer, and the one before it that leaned toward another subject. */
  const [told, before] = useMemo<[Told | null, Told | null]>(() => {
    let last: Told | null = null;
    for (let i = turns.length - 1; i > 0; i--) {
      const t = turns[i], q = turns[i - 1];
      if (t.role !== 'assistant' || !t.done || t.redo != null || q.role !== 'user' || !t.toks.length) continue;
      const calls = callsOf(t.toks), l = is && leansOn(is, calls);
      const lean = l && is ? { name: is.names[l.subject], hue: subjectHue(l.subject), seats: leaning(is, l.subject), lift: l.lift } : null;
      const did = t.own.length ? doneBy(t.toks) : null, own = did?.mine ? { words: colored(t.toks, did.by, t.own), did: did.mine, of: did.words, all: calls.reduce((a, b) => a + b, 0), calls: did.calls, same: did.same, seats: t.own.map((x) => [x, hueIn(t.own, x)] as const) } : null;
      const one = { own, lean, asked: q.text, said: t.toks.map((k) => k.text).join(''), tokens: t.toks.filter((k) => k.text).length, calls, checked: t.done.checked, identical: t.done.identical, machines: t.done.machines.length, fingerprint: t.done.fingerprint };
      if (!last) last = one;
      else if (last.lean && lean && lean.name !== last.lean.name) return [last, one];
      if (!last.lean) break;
    }
    return [last, null];
  }, [turns, is]);
  const proofs = (status?.proof?.length ? status.proof : REF.runs.map((r) => ({ ...r, fingerprint: '', reference: r.fingerprint }))) as Status['proof'];

  return (
    <>
      <div className={s.front}>
        <div className={s.bar} aria-live="polite">
          <span className={s.state}>
            <i className={ready ? s.dotOk : down ? s.dotBad : s.dotWait} />
            {ready ? 'Chamber ready' : down ? 'Floor unreachable' : status ? `Starting: ${status.step}` : 'Connecting'}
          </span>
          <span>
            <b className="num"><Roll value={machines.length || 6} live /></b> seat machines
          </span>
          <span>
            {status && status.audit.identical !== status.audit.checked ? (
              <>
                <b className={`num ${s.bad}`}>{status.audit.identical.toLocaleString('en-US')}/{status.audit.checked.toLocaleString('en-US')}</b> checked answers identical
              </>
            ) : (
              <>
                <b className="num"><Roll value={status ? status.audit.identical.toLocaleString('en-US') : '0'} live /></b> checked answers, all identical
              </>
            )}
          </span>
          <a className={s.raw} href={`${FLOOR}/v1/status`} target="_blank" rel="noreferrer">Raw status</a>
        </div>
        <Asking />

        <div className={s.grid} ref={grid}>
          <div className={s.chatCol} data-empty={!turns.length || undefined}>
            <div className={s.scroll} ref={scroller}>
              {!turns.length && page && <div className={s.empty}><p className={s.emptyHead}>{page.host ? 'Ask it about the page' : 'Ask it about your text'}</p><p className="note">It is a small open model, so check what matters. Under an answer about one thing you get the line of {page.host ? 'the page' : 'your text'} it comes closest to.</p></div>}
              {!turns.length && !page && (
                <div className={s.empty}>
                  <div>
                    <p className={s.emptyHead}>Or pick one</p>
                    <p className="note">Leave out anything private.</p>
                  </div>
                  <div className={s.chips}>
                    {STARTERS.map(({ q }) => (
                      <button key={q} className={s.chip} {...nearly(q)} disabled={!ready || running}>
                        {q}
                      </button>
                    ))}
                    <button className={s.chip} onClick={() => void askIt(SEAT)} disabled={!ready || running}>{SEAT}</button>
                    <button className={s.chip} {...nearly(NEWS)} disabled={!ready || running}>{NEWS} It was trained before that, so have it look it up</button>
                    <Link href="/page/" className={`${s.chip} ${s.desk}`}>Ask about the web page you’re on. There is a button for your bookmarks bar</Link>
                    <button className={s.chip} onClick={() => void handPage()} disabled={!ready || running}>Hand it a full page of A Christmas Carol, and ask what kind of person Scrooge is</button>
                    <button className={s.chip} {...nearly(EDIT, 0)} disabled={!ready || running}>Add a comment to a short piece of code, and see which words come back together</button>
                  </div>
                  <p className="note">Every word of the answer is written by experts held on six other machines. Click any word afterwards to see which 128 experts wrote it. It is a small 7B model trained on text from a few years ago, so it can be confidently wrong. The usual questions about Quorum itself get an answer we wrote. This is our public floor: our machines read what you type while it is still in the box, and holders who check the work get numbers from inside the model that can give parts of it away.</p>
                </div>
              )}
              {turns.map((t, ti) =>
                t.role === 'user' ? (
                  <div key={ti} className={s.user}>
                    <span className={s.who}>You</span>
                    {t.found && !t.about ? <Read found={t.found} asked={t.first ? t.text : undefined} /> : <Said text={t.text} />}
                    {t.about && <PageAsked page={t.about} text={t.found?.text} />}
                    {t.work && <WorkedOut work={t.work} />}
                  </div>
                ) : t.ours ? (
                  <div key={ti} className={s.bot} data-turn={ti}><span className={s.who}>Quorum</span><Ours note={t.ours} /></div>
                ) : (
                  <div key={ti} className={s.bot} data-turn={ti} data-gone={t.gone || undefined}>
                    <span className={s.who}>{t.gone ? 'Chamber, from memory' : (turns[ti - 1] as UserTurn).found && !(turns[ti - 1] as UserTurn).about ? 'Chamber, after reading' : 'Chamber'}</span>
                    <p className={s.answer}>
                      <Answer toks={t.toks} own={t.own} redo={t.redo ?? null} pinned={pin?.turn === ti ? pin.tok : null} marks={offIn(turns, ti)?.marks ?? NONE} onPin={running ? null : (tok) => setPin(tok === null ? null : { turn: ti, tok })} />
                      {!t.done && !t.error && <span className={s.caret} />}
                    </p>
                    {t.queue !== null && t.queue > 0 && <p className="note">{t.queue === 1 ? 'One answer ahead of yours' : `${t.queue} answers ahead of yours`}</p>}
                    {!t.toks.length && !t.queue && !t.error && !t.done && (t.read && t.read[1] >= LONG ? <Reading read={t.read} /> : t.prefillMs === null && <p className="note">Reading your message</p>)}
                    {t.error && <p className={s.err}>{t.error}</p>}
                    {t.done?.stopped === false && !t.home && ti === turns.length - 1 && t.redo == null && <p className={s.goOn}><button type="button" className="btn btn-ghost" disabled={running || !ready} onClick={() => { step('goon'); ask('Go on from where you stopped.'); }}>Go on</button><span>It stopped at {t.done.tokens} tokens, with more to say.</span></p>}
                    {t.done && (() => {
                      const u = turns[ti - 1] as UserTurn, first = turns[ti - 3], answer = t.toks.map((k) => k.text).join(''), by = offIn(turns, ti);
                      if (u.about) return <>{by && <Unsaid {...by} />}<LineOn page={u.about} q={u.text} answer={answer} /></>;
                      if (u.found) return <>{by && <Unsaid {...by} />}<RestsOn q={u.text} answer={answer} found={u.found} told={!!by?.marks.length} /></>;
                      if (by) return <Unsaid {...by} />;
                      return ti === turns.length - 1 && !t.home && t.redo == null && !u.work && askable(u.text) && !ofUs(u.text) && <LookUp key={ti} q={searchFor(u.text, first?.role === 'user' ? first.text : undefined)} busy={running || !ready} onFound={(f) => ask(u.text, 0, f)} />;
                    })()}
                    {t.done && ti === turns.length - 1 && !t.home && !!status?.own && <OwnSeats toks={t.toks} own={own} again={t.redo != null} stopped={t.stopped ?? ''} asked={t.own} busy={running || !ready} onTake={(seat) => void takeOwn(ti, seat)} />}
                    {t.done && !t.gone && (
                      <p className={s.meta}>
                        <span>{said(t.toks) === 1 ? '1 token' : `${said(t.toks)} tokens`}</span>
                        {!!t.mine && <span className={s.good}>first in line, {t.lent ? 'on a friend’s' : 'for your'} {t.mine === 1 ? 'seat' : `${t.mine} seats`}</span>}
                        {said(t.toks) >= 8 && <span>{t.done.tokPerSec.toFixed(1)} tok/s</span>}
                        {!!t.ready && <span className={s.good}>{t.ready === 1 ? 'first token was' : `first ${t.ready} tokens were`} ready when you asked</span>}
                        {(t.early ?? 0) >= LONG && <span className={s.good}>read {t.early} tokens before you asked</span>}
                        {(t.read?.[1] ?? 0) >= LONG ? <span className={s.good}>read {t.read![1]} tokens in {(t.done.firstMs / 1000).toFixed(1)} s</span> : t.ready === undefined && <span>first word {(t.done.firstMs / 1000).toFixed(1)} s</span>}
                        {t.done.right && t.done.passes ? <span title="When an answer repeats something already on the page, the floor tries several words in one trip and keeps the ones the model agrees with"><i className={s.key} />{t.done.passes} trips to the seats, tinted words came together</span> : null}
                        {t.done.promptTokens && !((t.early ?? 0) >= LONG) ? <span title="Prompt tokens the floor had already read, from the intro or the turns before, and did not read again">read {t.done.promptTokens - (t.done.reused ?? 0)} new of {t.done.promptTokens} prompt tokens</span> : null}
                        <span className={t.done.identical === t.done.checked ? s.good : s.bad}>
                          {t.done.identical}/{t.done.checked} checked answers identical
                        </span>
                        {t.home > 0 && <span className={s.sent}>answered with {t.home} seats empty</span>}
                        <span title={t.done.fingerprint}>fingerprint {t.done.fingerprint.slice(0, 12)}</span>
                        {is && <Leaned toks={t.toks} is={is} />}
                        {ti === turns.length - 1 && <a href="#picture">See this answer as a picture</a>}
                        <Link href="/word/" onClick={() => { const q = turns[ti - 1]; leaveTold(q?.role === 'user' ? q.text : '', t.toks); }}>Follow a word of it to Solana</Link>
                        {ti === 1 && !t.home && !(turns[0] as UserTurn).about && !(turns[0] as UserTurn).work && t.toks.length > 1 && t.toks.length <= MOST && <Resend q={(turns[0] as UserTurn).text} t={t} />}
                      </p>
                    )}
                  </div>
                ),
              )}
            </div>
            {kept && <p className={`${s.err} ${s.already}`} role="status">That site doesn’t let its words out. Copy the part you mean and paste it here.</p>}
            {page && <PageBar page={page} read={on?.found ? ahead.read : null} part={!!on?.part} ready={typed.rested && ahead.ready} had={!!had} begun={begun} busy={running || !ready} near={(q) => nearly(q, 0)} onAway={() => setPage(null)} onBack={(t) => { setPage(null); setDraft(t); box.current?.focus(); }} />}
            {ahead.read && !page && !wiki.found && <ReadingAlready read={ahead.read} />}
            {ahead.no && <p className={`${s.err} ${s.already}`} role="status">{ahead.no}</p>}
            <form
              className={s.composer}
              onSubmit={(e) => {
                e.preventDefault();
                void askIt(draft);
              }}
            >
              <textarea
                ref={box}
                value={draft}
                onChange={(e) => { brought.current = ''; setKept(false); setDraft(e.target.value); }}
                onPaste={(e) => {
                  const el = e.currentTarget, got = pasted(e.clipboardData.getData('text/plain'), draft.slice(0, el.selectionStart) + draft.slice(el.selectionEnd));
                  if (!got) return;
                  e.preventDefault(); brought.current = ''; setKept(false); bring(got);
                  // Whatever was marked in the box made way for it.
                  if (el.selectionEnd > el.selectionStart && !got.q) setDraft(draft.slice(0, el.selectionStart) + draft.slice(el.selectionEnd));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void askIt(draft);
                  }
                }}
                placeholder={ready ? page ? page.host ? 'Ask about this page' : 'Ask about your text' : 'Ask, or paste a long read' : 'The chamber is starting'}
                rows={2}
                maxLength={60_000}
                aria-label="Your message"
              />
              {running ? (
                <button type="button" className="btn btn-ghost" onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              ) : (
                <button type="submit" className="btn btn-primary" disabled={!ready || !!own.coming || waiting || !draft.trim()}>
                  Ask
                </button>
              )}
            </form>
            {status && !page && (wiki.found || !ahead.read) && <LookFirst on={wiki.on} set={wiki.set} typing={!!draft.trim()} looking={wiki.looking || waiting} none={wiki.none} found={wiki.found} read={ahead.read} ready={ahead.ready} begun={begun} soon={!!status.soon} work={!!draft && !!workOut(draft, undefined, lastWork(turns))} />}
          </div>

          <div className={s.mapCol}>
            <div className={s.mapHead}>
              <span className={s.mapTitle}>Experts at work</span>
              <span className="note mono">
                {shown
                  ? `token ${shown.i} · ${JSON.stringify(shown.tok.text)} · ${shown.tok.e.length * (shown.tok.e[0]?.length ?? 0)} experts · ${new Set(shown.tok.m.flat()).size} machines · ${took(shown.tok)}`
                  : '16 layers × 64 experts = 1,024 seats'}
              </span>
            </div>
            <canvas ref={cv} className={s.canvas} aria-label="A grid of 16 layers by 64 experts, colored by the seat machine that holds each one, lit when an expert answers" />
            {status?.rooms && (
              <div className={s.home}>
                <span id="home-label">Send seats home</span>
                <div role="group" aria-labelledby="home-label">
                  {[0, 0.1, 0.25, 0.5].map((v) => <button key={v} type="button" aria-pressed={share === v} disabled={running} onClick={() => empty(v)}>{v ? `${v * 100}%` : 'None'}</button>)}
                </div>
                <p>{share ? `${Math.round(share * LAYERS * EXPERTS)} seats are empty now, drawn by lot, and the model goes to the best experts still in the room. In our test it got ${GOT_RIGHT[share]} next words right this way, against ${GOT_RIGHT[0]} with everyone there.${share === 0.5 ? ' Expect it to ramble.' : ''} The first word takes about ten seconds, since it reads the chat again with those seats gone.` : 'What if some holders are away? Empty some seats and ask again.'}</p>
              </div>
            )}
            <div className={s.legend}>
              <span><i className={s.lgBand} />Seat machine holding the expert</span>
              <span><i className={s.lgLit} />Answering this word</span>
              {share > 0 && <span><i className={s.lgHome} />Empty seat</span>}
              <span><i className={s.lgCopy} />Floor keeps its own copy and checks every answer</span>
            </div>
            <div className="table-scroll">
              <table className={`table ${s.lanes}`}>
                <thead>
                  <tr>
                    <th>Machine</th>
                    <th className="r">Experts</th>
                    <th className="r">Calls<span className={`${s.wide} ${s.roomy}`}>, this answer</span></th>
                    <th className="r">Vouchers</th>
                    <th className={`r ${s.wide}`}>Tab total</th>
                    <th className={`r ${s.wide}`}>ms per call</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m, i) => {
                    const l = lanes[i];
                    return (
                      <tr key={i} className={m.bad ? s.out : undefined}>
                        <td className="nw">
                          <i className={s.sw} style={{ background: spectrumRgba(hueT(i, n), 1) }} />
                          {m.label}
                          {m.node && <span className={`${s.node} ${s.wide} ${s.roomy}`} title={m.node}>{short(m.node, 4)}</span>}
                          {m.bad && <span className={s.caught} title={m.bad}>caught, dropped</span>}
                        </td>
                        <td className="r num">{m.seats || '…'}</td>
                        <td className="r num">{(l?.calls ?? 0).toLocaleString('en-US')}</td>
                        <td className="r num nw">
                          {l?.vouchers ? (
                            <span title={l.last ? `cumulative ${l.last.cumulative} micro-USDC, signature ${l.last.sig.slice(0, 16)}…` : ''}>
                              {l.vouchers}<span className={s.wide}> signed</span> · {l.noCrypto ? 'no Ed25519 here' : <span className={s.good} title="verified in this browser">{l.verified}<span className={`${s.wide} ${s.roomy}`}> verified here</span> ✓</span>}
                            </span>
                          ) : (
                            <span className={s.dim}>none yet</span>
                          )}
                        </td>
                        <td className={`r num ${s.wide}`}>{usd(l?.last?.cumulative ?? m.paidMicro)}</td>
                        <td className={`r num ${s.wide}`}>{m.avgMs ?? '…'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="note">
              Checked during this answer: <span className="num">{audit[1]}/{audit[0]}</span> identical. A voucher is a promise to pay, signed by the floor&apos;s session key: each machine checks it before answering past its credit, and this page checks it again with your browser&apos;s own Ed25519. These machines are ours, so nothing in this table settles on chain. A holder&apos;s vouchers cash in on Solana.
            </p>
          </div>
        </div>
      </div>

      {told && <AnswerPicture told={told} before={before} ask={ready && !running ? (q) => { grid.current?.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' }); ask(q); } : null} />}
      {status?.second && <SecondLook v={status.second} reading={status.reading} />}

      <section className={s.proof} id="proof">
        <div className={s.proofHead}>
          <h2 className="display">One machine or six, the same bits.</h2>
          <p className="lede">
            Three fixed prompts with fixed seeds. The fingerprint is a SHA-256 over every logit the model produced, token by token. A single machine holding all 1,024 experts, with no network in between, ran them once; the six-machine chamber runs them every time it starts. Run one again yourself.
          </p>
        </div>
        <div className={s.proofs}>
          {proofs.map((p) => {
            const mine = replay?.seed === p.seed ? replay : null;
            const ref = p.reference ?? REF.runs.find((r) => r.seed === p.seed)?.fingerprint ?? null;
            return (
              <article key={p.seed} className={s.pcard}>
                <p className={s.pprompt}>{p.prompt}</p>
                <p className={s.ptext}>
                  <Parts parts={boldParts([mine ? mine.text || ' ' : p.text])[0]} />
                  {cut(p.seed) && (!mine || mine.done) ? '…' : ''}
                </p>
                {cut(p.seed) && <p className={s.cap}>Stops at {p.maxNew ?? REF.runs.find((r) => r.seed === p.seed)?.maxNew} tokens, as every run of this prompt does</p>}
                <dl className={s.prints}>
                  <dt>Six machines</dt>
                  <dd className="mono">{p.fingerprint ? <Decode text={p.fingerprint.slice(0, 32)} /> : '…'}</dd>
                  <dt>One machine</dt>
                  <dd className="mono">{ref ? <Decode text={ref.slice(0, 32)} /> : '…'}</dd>
                  {mine?.done?.proof && (
                    <>
                      <dt>Your run</dt>
                      <dd className="mono"><Decode text={mine.done.proof.fingerprint.slice(0, 32)} live /></dd>
                    </>
                  )}
                </dl>
                {mine?.done?.proof ? (
                  <p className={mine.done.proof.matchesReference !== false && mine.done.proof.matchesBoot ? s.same : s.diffs}>
                    {mine.done.proof.matchesReference !== false && mine.done.proof.matchesBoot ? 'Identical to both, bit for bit' : 'Different: this would be a bug, please tell us'}
                  </p>
                ) : p.fingerprint && ref ? (
                  <p className={p.fingerprint === ref ? s.same : s.diffs}>{p.fingerprint === ref ? 'Identical' : 'Different'}</p>
                ) : null}
                {mine?.error && <p className={s.err}>{mine.error}</p>}
                <button className="btn btn-ghost" onClick={() => rerun(p.seed)} disabled={!ready || running}>
                  {mine?.running ? 'Running on six machines' : 'Run it again'}
                </button>
              </article>
            );
          })}
        </div>
        <p className="note">
          Weights root <span className="mono" title={REF.weightsRoot}>{REF.weightsRoot.slice(0, 16)}…</span>: a Merkle root over all 1,024 experts as each machine holds them. Model{' '}
          <a className="link" href={`https://huggingface.co/${REF.model.startsWith('OLMoE') ? 'allenai/' + REF.model : REF.model}/tree/${REF.revision}`} target="_blank" rel="noreferrer">
            {REF.model} at {REF.revision.slice(0, 7)}
          </a>
          , Apache-2.0.
        </p>
      </section>
    </>
  );
}
