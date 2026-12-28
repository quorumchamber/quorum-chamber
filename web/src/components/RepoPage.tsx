'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import data from '@/data/repos.json';
import { leaveAsk, leaveProject } from '@/lib/ask';
import { useAskAhead } from '@/lib/askAhead';
import { brand } from '@/lib/brand';
import type { Grabbed } from '@/lib/grab';
import { canPick, dropped, fromFolder, fromGitHub, listed, pickFolder, Sorry, toldOf, words, type Count } from '@/lib/readRepo';
import { CALLS, parts, repoOf, round, spelled, verdict, WHOLE, type Part } from '@/lib/repo';
import { drawRepo } from '@/lib/picture';
import { keepFiles } from '@/lib/source';
import { fillSquare, tint } from '@/lib/square';
import { step } from '@/lib/step';
import type { Words as List } from '@/lib/words';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { OF_CODE } from './PageBar';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './RepoPage.module.css';

type Shown = { name: string; repo: string | null; parts: Part[]; exact: boolean; files: number; left: string | null; told: Count['told'] };
/** 301 million, 11.5 billion. */
const many = (x: number) => (x < 1e9 ? `${n(x / 1e6)} million` : `${(x / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })} billion`);
const n = (x: number) => Math.round(x).toLocaleString('en-US');
const SHELF = data.repos as { name: string; repo: string; files: number; tokens: number; parts: Part[]; docs: string[] }[];
const kept = (r: (typeof SHELF)[number]): Shown => ({ name: r.name, repo: r.repo, parts: r.parts, exact: true, files: r.files, left: null, told: toldOf(r.repo, r.docs) });
const SAYS: Record<Sorry['why'], string> = {
  missing: 'GitHub shows no public code at that address. If it’s yours, pick its folder on this computer instead.',
  busy: 'GitHub lets one connection look only so often, and that’s used up for now. Try again in a while, or pick a folder on this computer.',
  empty: 'There is no text in there to count.',
  away: 'That didn’t come through. Check the connection and try once more.',
};

/** The project in GLM-5.2's square, filled in front of the visitor. */
function Square({ parts: ps, all }: { parts: Part[]; all: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches, began = performance.now(); let frame = 0;
    const draw = (part: number) => {
      const size = Math.round(el.clientWidth * Math.min(2, devicePixelRatio)), g = el.getContext('2d')!; if (!size) return; if (el.width !== size) el.width = el.height = size;
      g.clearRect(0, 0, size, size);
      fillSquare(g, 0, 0, size, ps, all, part);
    };
    const move = (now: number) => { const t = calm ? 1 : Math.min(1, (now - began) / 700); draw(1 - (1 - t) ** 3); if (t < 1) frame = requestAnimationFrame(move); };
    frame = requestAnimationFrame(move); const watch = new ResizeObserver(() => draw(1)); watch.observe(el);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [ps, all]);
  return <canvas ref={ref} aria-hidden="true" />;
}

/** A question about the project, taken to the live chamber with its README and documents. */
function AskIt({ shown, busy }: { shown: Shown; busy: boolean }) {
  const [q, setQ] = useState(''), [near, setNear] = useState(''), [at, setAt] = useState<'' | 'reading' | 'none'>(''), [page, setPage] = useState<Grabbed | null>(null), router = useRouter(), now = useRef(shown), box = useRef<HTMLElement>(null); now.current = shown;
  const ahead = useAskAhead(busy ? null : page, near || q), latest = useRef(ahead); latest.current = ahead;
  /** Its documents, fetched once for each project. */
  const got = useRef<{ of: Shown; page: Promise<Grabbed | null> } | null>(null);
  const read = (of: Shown) => (got.current?.of === of ? got.current : (got.current = { of, page: of.told().catch(() => ({ text: '', files: new Map<string, string>() })).then(({ text, files }) => (text.length < 200 ? null : (keepFiles({ text, repo: of.repo, files }), { title: of.name, host: of.repo ? 'github.com' : 'your folder', text, all: text, code: true }))) })).page;
  // Somebody who stays at the question box has them read already when the question comes.
  useEffect(() => {
    setAt(''); setPage(null); if (busy) return; let wait: ReturnType<typeof setTimeout> | undefined, gone = false; router.prefetch('/live/');
    const look = new IntersectionObserver(([e]) => { clearTimeout(wait); if (e.isIntersecting) wait = setTimeout(() => { look.disconnect(); void read(shown).then((p) => { if (!gone) setPage(p); }); }, 600); }, { threshold: 0.4 });
    look.observe(box.current!); return () => { gone = true; clearTimeout(wait); look.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, busy]);
  const go = async (text: string) => {
    if (!text.trim() || at === 'reading' || busy) return; const of = shown; let p = page;
    if (!p) { setAt('reading'); p = await read(of); if (now.current !== of) return; if (!p) return setAt('none'); }
    step('repoask'); leaveProject({ page: p, ...(page ? latest.current.press(text) : {}) }); leaveAsk(text.trim()); router.push(`/live/${new URLSearchParams(window.location.search).has('test') ? '?test' : ''}`);
  };
  /** A question to press is taken for the one that comes as soon as the pointer rests on it, or a finger is down. */
  const nearly = (x: string) => ({ onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse') setNear(x); }, onPointerLeave: (e: PointerEvent) => { if (e.pointerType === 'mouse') setNear(''); }, onPointerDown: () => setNear(x), onFocus: () => setNear(x), onBlur: () => setNear('') });
  return (
    <section className={s.it} ref={box} aria-labelledby="it-h">
      <h2 id="it-h">Ask {shown.name} something</h2>
      <div>
        <form onSubmit={(e) => { e.preventDefault(); void go(q); }}><input value={q} onChange={(e) => setQ(e.target.value)} aria-label={`A question about ${shown.name}`} placeholder="How do I build it?" maxLength={300} enterKeyHint="go" /><button type="submit" className="btn btn-primary" disabled={at === 'reading' || busy}>Ask</button></form>
        <ul>{OF_CODE.map((x) => <li key={x}><button type="button" className="btn btn-ghost" disabled={at === 'reading' || busy} {...nearly(x)} onClick={() => void go(x)}>{x}</button></li>)}</ul>
        <p role="status">{at === 'reading' ? 'Reading its README and docs' : at === 'none' ? 'There’s no README or other documentation in there to answer from.' : `GLM-5.2’s seats aren’t open yet, so a smaller open model on Quorum answers. ${shown.repo ? 'It looks your question up in the README and docs, and links the line on GitHub its answer is closest to.' : 'Your question goes to our server with the few passages of the README and docs that fit it. The rest of the folder stays here.'}`}</p>
      </div>
    </section>
  );
}

const LINE = 'for (int i = 0; i < soldiers; i++) wakeUp(soldiers[i]);';
/** A line cut the way GLM-5.2 cuts it. */
function Cuts() {
  const [text, setText] = useState(LINE), [list, setList] = useState<List | null>(null), ref = useRef<HTMLElement>(null);
  useEffect(() => { const look = new IntersectionObserver(([e]) => { if (e.isIntersecting) { look.disconnect(); words().then(setList, () => {}); } }, { rootMargin: '300px' }); look.observe(ref.current!); return () => look.disconnect(); }, []);
  const cut = list?.shown(text) ?? null, many = cut?.length ?? 0;
  return (
    <section className={s.cuts} ref={ref} aria-labelledby="cuts-h">
      <h2 id="cuts-h">See how it cuts a line</h2>
      <p>GLM-5.2 doesn’t read letters. It reads tokens, pieces of words out of a list of 154,820.</p>
      <label htmlFor="cuts-in">Type or paste anything</label>
      <textarea id="cuts-in" rows={3} maxLength={4000} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      <p className={s.out} aria-hidden="true">{cut ? cut.map((t, i) => t && <span key={i} data-k={i % 4}>{t}</span>) : text}</p>
      <p className={s.many} aria-live="polite">{cut ? <><b className="num">{n(many)}</b> {many === 1 ? 'token' : 'tokens'}{many > 0 && <> for {n([...text].length)} letters</>}</> : 'Fetching its list, 0.7 MB'}</p>
    </section>
  );
}

export function RepoPage() {
  const [typed, setTyped] = useState(''), [shown, setShown] = useState<Shown>(() => kept(SHELF[0])), [off, setOff] = useState<Set<string>>(new Set()), [busy, setBusy] = useState<{ name: string; done: number; of: number } | null>(null), [wrong, setWrong] = useState(''), [copied, setCopied] = useState(false), [over, setOver] = useState(false);
  const going = useRef<AbortController | null>(null), input = useRef<HTMLInputElement>(null), result = useRef<HTMLDivElement>(null);
  const on = shown.parts.filter((p) => !off.has(p.name)), all = on.reduce((t, p) => t + p.tokens, 0), share = all / WHOLE, fits = share <= 1, whole = !off.size;

  const down = () => { if (window.innerWidth < 900) result.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  /** The address names what's on the screen, so a reload or a copied address shows the same. */
  const at = (repo: string) => history.replaceState(null, '', `#${repo}`);
  const show = (x: Shown) => { setShown(x); setOff(new Set()); setWrong(''); setCopied(false); };
  const run = async (name: string, repo: string | null, count: (tell: (done: number, of: number) => void, stop: AbortSignal) => Promise<Count>) => {
    going.current?.abort(); const mine = new AbortController(); going.current = mine; setWrong(''); setBusy({ name, done: 0, of: 0 });
    try {
      const c = await count((done, of) => { if (going.current === mine) setBusy({ name, done, of }); }, mine.signal); if (going.current !== mine) return;
      const { lock, other, large } = c.left, out = [lock && `${n(lock)} lock ${lock === 1 ? 'file' : 'files'}`, other && `${n(other)} ${other === 1 ? 'file' : 'files'} that ${other === 1 ? 'isn’t' : 'aren’t'} text`, large && `${n(large)} over 4 MB`].filter(Boolean).join(', ');
      if (repo) at(repo); show({ name, repo, parts: parts(c.counted), exact: c.exact, files: c.files, left: out || null, told: c.told });
      down();
    } catch (e) { if (going.current === mine) setWrong(e instanceof Sorry ? SAYS[e.why] : SAYS.away); } finally { if (going.current === mine) { going.current = null; setBusy(null); } }
  };
  const look = (text: string, own = true) => {
    const repo = repoOf(text); if (!repo) return setWrong('Give it an address like github.com/owner/name, or just owner/name.');
    if (own) step('repolook');
    const known = SHELF.find((r) => r.repo.toLowerCase() === repo.toLowerCase()); if (known) { going.current?.abort(); going.current = null; setBusy(null); at(known.repo); show(kept(known)); return down(); }
    void run(repo.split('/')[1], repo, (tell, stop) => fromGitHub(repo, tell, stop));
  };
  useEffect(() => {
    const read = () => { const r = repoOf(decodeURIComponent(window.location.hash.slice(1))); if (r) { setTyped(r); look(r, false); step('repolink'); } };
    read(); addEventListener('hashchange', read); return () => { removeEventListener('hashchange', read); going.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ask = (e: FormEvent) => { e.preventDefault(); look(typed); };
  const folder = (got: { name: string; files: { path: string; file: File }[] } | null) => { if (!got) return; step('repofolder'); setTyped(''); history.replaceState(null, '', window.location.pathname + window.location.search); void run(got.name, null, (tell, stop) => fromFolder(got.files, tell, stop)); };
  const pick = () => { if (canPick()) void pickFolder(new AbortController().signal).then(folder, () => setWrong(SAYS.away)); else input.current?.click(); };

  const link = `${brand.site}/repo/${shown.repo ? `#${shown.repo}` : ''}`, called = shown.repo && SHELF.some((r) => r.repo === shown.repo) ? shown.name : shown.repo ?? 'my project';
  const says = fits
    ? `GLM-5.2 could read all of ${called} at once${share <= 0.5 ? `, and most of its memory would still be free` : ''}.\n\n${shown.exact ? n(all) : spelled(all, false)} tokens, out of the 1,048,576 it can keep in front of it. How long is yours?`
    : `${called[0].toUpperCase() + called.slice(1)} is ${share < 10 ? share.toFixed(1) : n(share)} times too long for GLM-5.2 to read at once.\n\n${shown.exact ? n(all) : spelled(all, false)} tokens. It can keep 1,048,576 in front of it. How long is yours?`;

  const pic = useRef<HTMLDivElement>(null), sheet = useMemo(() => ({ name: shown.repo ?? 'My project', parts: shown.parts.filter((p) => !off.has(p.name)), exact: shown.exact, named: !!shown.repo }), [shown, off]);
  const draw = useCallback((c: HTMLCanvasElement, face: string) => drawRepo(c, { ...sheet, all: sheet.parts.reduce((t, p) => t + p.tokens, 0) }, face), [sheet]);

  return (
    <div onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target || !e.relatedTarget) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); void dropped(e.dataTransfer.items).then(folder); }}>
      <Came to="repo" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <div className={s.top}>
            <div className={s.left}>
              <h1 className="display" data-r=""><Words>Can GLM-5.2 read</Words><br /><span className="lit"><Words>your whole repo?</Words></span></h1>
              <p className="lede">The open model can keep 1,048,576 tokens in front of it at once. Name a project on GitHub and see how much of that it takes.</p>
              <form className={s.ask} onSubmit={ask}>
                <label htmlFor="repo-in">A public project on GitHub</label>
                <div><input id="repo-in" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="github.com/owner/name" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="url" enterKeyHint="go" /><button type="submit" className="btn btn-primary">Count it</button></div>
              </form>
              <p className={s.or}><button type="button" className="btn btn-ghost" onClick={pick}>Pick a folder on this computer</button><span>Or drop one anywhere on this page. It’s counted here and sent nowhere.</span></p>
              <input ref={input} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(e) => { if (e.target.files?.length) folder(listed(e.target.files)); e.target.value = ''; }} />
              {wrong && <p className={s.wrong} role="alert">{wrong}</p>}
              <div className={s.shelf}>
                <h2>Ones we counted</h2>
                <ul>{SHELF.map((r) => <li key={r.repo}><button type="button" aria-pressed={!busy && shown.repo === r.repo} onClick={() => { setTyped(r.repo); look(r.repo); }}><span>{r.name}</span><b className="num">{r.tokens < WHOLE ? `${Math.round((r.tokens / WHOLE) * 100)}%` : `${(r.tokens / WHOLE).toFixed(1)}×`}</b></button></li>)}</ul>
              </div>
            </div>
            <div className={s.right} ref={result} data-over={over || undefined}>
              <div className={s.square} data-busy={busy ? '' : undefined}><Square parts={on} all={all} /></div>
              <div className={s.sum} aria-live="polite">
                {busy ? <><p className={s.big}>{busy.name}</p><p>{busy.of ? `Reading ${n(busy.done)} of ${n(busy.of)} files` : 'Looking at what’s in there'}</p></> : <>
                  <p className={s.big}>{shown.name}. {all ? verdict(all) : 'Nothing left to count.'}</p>
                  <p><b className="num">{spelled(all, shown.exact).replace(/^a/, 'A')}</b> tokens{whole ? <> in {n(shown.files)} {shown.files === 1 ? 'file' : 'files'}</> : ' in what you kept'}. {fits ? 'The whole square is what GLM-5.2 can read at once.' : `Each of the ${n(Math.ceil(share))} squares is as much as GLM-5.2 can read at once.`}</p>
                </>}
              </div>
              <ul className={s.parts} aria-label="By folder">
                {shown.parts.map((p, i) => { const gone = off.has(p.name), k = on.indexOf(p); return (
                  <li key={p.name}><button type="button" aria-pressed={!gone} disabled={!!busy} title={gone ? 'Count it again' : 'Leave it out'} onClick={() => { const next = new Set(off); if (gone) next.delete(p.name); else next.add(p.name); setOff(next); }}>
                    <i style={{ background: gone ? 'transparent' : tint(k, on.length) }} /><span>{p.name}</span><b className="num">{round(p.tokens, shown.exact)}</b>
                  </button></li>); })}
              </ul>
              <p className={s.hint}>Press a folder to leave it out.{shown.left && ` Not counted: ${shown.left}.`}{!shown.exact && ' It has too many files to read them all from here, so we read a part of each kind and worked out the rest. On twelve projects that was never more than 7% off.'}</p>
              <div className={s.acts}>
                <button type="button" className="btn btn-primary" disabled={!!busy || !all} onClick={() => pic.current?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>Post it with a picture</button>
                {shown.repo && <button type="button" className="btn btn-ghost" onClick={() => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); step('passed'); }, () => {})}>{copied ? 'Copied' : 'Copy the link'}</button>}
              </div>
            </div>
            <AskIt shown={shown} busy={!!busy} />
          </div>
          <div ref={pic} className={s.picture}>
            <Picture draw={draw} name={`${(shown.repo ?? 'my-project').replace(/[^A-Za-z0-9._-]+/g, '-')}-in-glm-5.2.png`} url={link} text={says} title={shown.repo ? `Show them ${shown.name}` : 'Show them yours'} label={`${sheet.name} in the square of what GLM-5.2 can read at once. ${verdict(all)}`}
              note={shown.repo ? 'Everything on it is public on GitHub.' : 'Neither the folder’s name nor anything in it is on the picture.'}>
              {shown.repo ? 'The square is everything GLM-5.2 can keep in front of it at once. Its folders fill it in color.' : 'The square is everything GLM-5.2 can keep in front of it at once. Your folders fill it in color, without their names.'}
            </Picture>
          </div>
          <section className={s.why}>
            <h2>Reading {called === 'my project' ? 'it' : called} once is {many(all * CALLS)} calls</h2>
            <div>
              <p>Every token GLM-5.2 reads goes past 75 layers of experts, and 8 of 256 answer in each. That’s 600 calls a token. Quorum cuts those experts into 19,200 seats, small enough for people’s own computers, with Solana settling the calls.</p>
              <p>The smaller model that answers here is cut up the same way, and <Link className="link" href="/sit/">you can take one of its seats</Link>.</p>
            </div>
          </section>
          <Cuts />
          <p className={s.how}>Counted with GLM-5.2’s own published list of tokens, which GLM-5.4 and GLM-4.7-Flash use as well, and checked against the published library on 7,615 texts. Pictures, lock files and other files that aren’t text are left out, and so are the folders tools fill, like node_modules. A chat adds a few tokens for each message. The projects on the shelf were counted on {new Date(`${data.counted}T00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}, and none of them has anything to do with us. Your browser asks GitHub itself, so counting tells us nothing about the project. A question goes to our server together with the passages of the docs that fit it.</p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
