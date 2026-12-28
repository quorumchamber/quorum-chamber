'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import told from '@/data/told.json';
import { takeTold } from '@/lib/carry';
import { chat } from '@/lib/floor';
import { books, fold, GLM_ID, GLM_SEATS, hashAt, hex, listed, SEATS, TAB, unpackTold, wordsOf, type Books, type Listed, type Token } from '@/lib/wordtrace';
import { drawGlm, glmSays } from '@/lib/glm-picture';
import { step } from '@/lib/step';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { WordFold } from './WordFold';
import { Words } from './Words';
import s from './WordTrace.module.css';

const KEPT = unpackTold(told), n = (v: number) => v.toLocaleString('en-US'), account = (a: string) => `https://solscan.io/account/${a}`;
/** How long a word stays before the next one takes its turn, until somebody presses one. */
const TURN = 3200, START = 57;
const eights = (h: string) => h.match(/.{8}/g)!;

function Digits({ of, live }: { of: string | null; live?: boolean }) {
  return <code className={s.digits} data-live={live || undefined}>{(of ? eights(of) : Array<string>(8).fill('········')).map((p, i) => <span key={i}>{p}</span>)}</code>;
}

/** GLM-5.2's number as Solana has it, and a button that makes the browser work out the same one from all 19,200 fingerprints. */
function GlmFold() {
  const [on, setOn] = useState<Listed | null>(null), [lost, setLost] = useState(false), [at, setAt] = useState<'' | 'load' | 'fold' | 'bad'>(''), [got, setGot] = useState<{ root: string; hashes: number; ms: number } | null>(null);
  const read = () => { setLost(false); void listed(GLM_ID).then(setOn, () => setLost(true)); };
  useEffect(read, []);
  const go = async () => {
    setAt('load');
    if (!on) read();
    try {
      const r = await fetch('/glm-5.2.prints');
      if (!r.ok) throw new Error();
      const prints = new Uint8Array(await r.arrayBuffer());
      setAt('fold');
      const t0 = performance.now(), rows = await fold(prints);
      setGot({ root: hex(rows.at(-1)!), hashes: rows.slice(1).reduce((sum, row) => sum + row.length / 32, 0), ms: performance.now() - t0 });
      setAt('');
    } catch { setAt('bad'); }
  };
  const same = !!got && !!on && got.root === on.root, busy = at === 'load' || at === 'fold';
  const folded = same ? { ...got, slot: on.slot } : null;
  useEffect(() => { if (same) step('glmfold'); }, [same]);
  const drawn = useCallback((c: HTMLCanvasElement, face: string, mono: string) => { if (folded) drawGlm(c, folded, face, mono); }, [folded?.root, folded?.hashes, folded?.ms, folded?.slot]);
  const says = same ? `The same number. Your browser did ${n(got.hashes)} hashes in ${n(Math.max(1, Math.round(got.ms)))}\u00a0ms and read Solana at slot ${n(on.slot)}.`
    : at === 'load' ? 'Getting the fingerprints, 0.6 MB' : at === 'fold' ? 'Folding' : at === 'bad' ? 'The fingerprints didn’t load. Press it again.'
    : lost ? 'Solana’s public address didn’t answer. The account is linked, so you can still look.' : got && on ? 'These don’t match. Please tell us on X.' : '';
  return (
    <section id="glm" className={s.glm}>
      <div>
        <h2 className="display">GLM-5.2 is on Solana too</h2>
        <p>{n(GLM_SEATS)} seats, 386 GB of open weights, and fifteen folds instead of ten. Its number was written on December 27, and the program has no way to edit it.</p>
        <p>The seats are listed but closed. Nothing answers for GLM-5.2 yet, so they pay nothing today, and they open when there’s a machine ready to call them. Until then you can <Link className="link" href="/seat/#real">make one in your browser</Link> and check it against this number.</p>
        <p className={s.go}>
          {same ? <Link className="btn btn-primary" href="/sit/">Sit in the one that answers</Link> : <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void go()}>{busy ? 'Folding' : 'Fold all 19,200 yourself'}</button>}
          <a className="btn btn-ghost" href={account(on?.model ?? 'AEWGGVvcrz3WoTREn2bCWCZf8sph4qR7zbMZj8Ngckqg')} target="_blank" rel="noopener noreferrer">See its account</a>
        </p>
      </div>
      <div className={s.held}><h3>Solana has</h3><Digits of={on?.root ?? null} live={same} /><p role="status" data-same={same || undefined}>{says || '\u00a0'}</p></div>
      {folded && (
        <Picture className={`panel ${s.keep}`} draw={drawn} name="quorum-glm-5.2.png" url="https://quorumchamber.com/word/#glm" title="Keep this" note="The number in it can’t change. The program has no way to edit it."
          label={`My browser folded all 19,200 seats of GLM-5.2. It got the number written on Solana. ${glmSays(folded)}`} text={'My browser folded all 19,200 seats of GLM-5.2 and got the exact number written on Solana. Try it, it takes a second. @quorumchamber'}>
          Whoever opens the link can press the same button and watch their own browser get the same number.
        </Picture>
      )}
    </section>
  );
}

export function WordTrace() {
  const [tokens, setTokens] = useState<Token[]>(KEPT), [asked, setAsked] = useState(told.q), [draft, setDraft] = useState(''), [at, setAt] = useState(START), [mine, setMine] = useState(false);
  const [talk, setTalk] = useState<'idle' | 'line' | 'busy'>('idle'), [why, setWhy] = useState(''), [rows, setRows] = useState<{ all: Uint8Array[]; ms: number } | null>(null), [chain, setChain] = useState<Books | null>(null), [lost, setLost] = useState('');
  const stop = useRef<AbortController | null>(null), words = useMemo(() => wordsOf(tokens), [tokens]), word = words[Math.min(at, words.length - 1)];

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      const r = await fetch('/olmoe.prints', { signal: ac.signal });
      if (!r.ok) throw new Error();
      const prints = new Uint8Array(await r.arrayBuffer()), t0 = performance.now(), all = await fold(prints);
      setRows({ all, ms: performance.now() - t0 });
    })().catch(() => { if (!ac.signal.aborted) setLost('The seats’ fingerprints didn’t load. Reload the page to try again.'); });
    const look = () => books(ac.signal).then(setChain, () => { if (!ac.signal.aborted) setLost((v) => v || 'Solana’s public address didn’t answer. The account is linked below, so you can still compare.'); });
    void look();
    return () => { ac.abort(); stop.current?.abort(); };
  }, []);

  // An answer brought over from the live page takes the kept one's place, open at its longest word.
  useEffect(() => {
    const own = takeTold();
    if (!own) return;
    const said = wordsOf(own.tokens);
    if (!said.length) return;
    setTokens(own.tokens); setAsked(own.q); setMine(true);
    setAt(said.reduce((best, w, i) => (w.text.length > said[best].text.length ? i : best), 0));
  }, []);

  useEffect(() => {
    if (mine || talk !== 'idle' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => { if (!document.hidden) setAt((v) => (v + 1) % KEPT_WORDS); }, TURN);
    return () => clearInterval(t);
  }, [mine, talk]);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || talk !== 'idle') return;
    const ac = (stop.current = new AbortController()), got: Token[] = [];
    let broke = '';
    setMine(true); setWhy(''); setTalk('line');
    step('ask');
    try {
      await chat({ messages: [{ role: 'user', content: q }], maxTokens: 80 }, {
        token: (d) => { if (!got.length) { setAsked(q); setDraft(''); setTalk('busy'); } got.push({ text: d.text, e: d.e }); setTokens(got.slice()); setAt(wordsOf(got).length - 1); },
        error: (d) => { broke = d.message; },
      }, ac.signal);
      if (broke || !got.length) setWhy(broke ? `${broke[0].toUpperCase()}${broke.slice(1)}.` : 'The model had nothing to say to that. Try another question.');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setWhy('The live model can’t be reached right now. Try again in a minute.');
    }
    setTalk('idle');
  };

  const top = rows ? hex(rows.all.at(-1)!) : null, same = !!top && !!chain && top === chain.root, seat = word?.seats[Math.floor(word.seats.length / 2)] ?? 0;
  return (
    <>
      <Came to="word" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Follow a word</Words></span> <span className="lit"><Words>down to Solana.</Words></span></h1>
            <p className="lede">The open AI on this site is cut into 1,024 seats. Press any word it said to see which seats were called for it, and how their fingerprints fold into the one number written on Solana.</p>
          </header>

          <section className={s.say} aria-label="What the model said">
            <div className={s.top}>
              <p className={s.q}>{asked}</p>
              <form className={s.ask} onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask it something of your own" aria-label="Your question" maxLength={400} autoComplete="off" enterKeyHint="send" />
                <button type="submit" className="btn btn-ghost" disabled={talk !== 'idle'}>{talk === 'idle' ? 'Ask' : talk === 'line' ? 'Asking' : 'Answering'}</button>
              </form>
            </div>
            <p className={s.words}>{words.map((w, i) => <Fragment key={i}><button type="button" aria-pressed={w === word} onClick={() => { setMine(true); setAt(i); }}>{w.text}</button>{' '}</Fragment>)}</p>
            {why && <p className={s.why} role="status">{why}</p>}
          </section>

          <figure className={s.picture}>
            <WordFold word={word?.text ?? ''} seats={word?.seats ?? []} play={talk === 'idle'} label={`${n(word?.seats.length ?? 0)} of 1,024 seats were called for “${word?.text ?? ''}”. In ten rows their fingerprints fold, two by two, into one.`} />
            <figcaption className={s.cap}>{word ? `${n(word.calls)} calls to ${n(word.seats.length)} of the 1,024 seats. At every row down, two fingerprints are hashed into one.` : ' '}</figcaption>
          </figure>

          <section className={s.both} aria-label="The two numbers">
            <div><h2>Your browser got</h2><Digits of={top} /></div>
            <div><h2>Solana has</h2><Digits of={chain?.root ?? null} live={same} /></div>
            <p role="status" data-same={same || undefined}>{same ? `The same number. Your browser did 1,023 hashes in ${n(Math.max(1, Math.round(rows!.ms)))}\u00a0ms and read Solana at slot ${n(chain!.slot)}.` : lost || (top && chain ? 'These don’t match. Please tell us on X.' : 'Folding, and asking Solana')}</p>
          </section>

          {rows && word && (
            <details className={s.steps}>
              <summary>The ten steps for seat {n(seat)}</summary>
              <ol>{rows.all.slice(0, -1).map((_, r) => { const i = seat >> r; return <li key={r}><code>{hashAt(rows.all, r, i).slice(0, 16)}</code><span>with its neighbor</span><code>{hashAt(rows.all, r, i ^ 1).slice(0, 16)}</code><span>makes</span><code>{hashAt(rows.all, r + 1, i >> 1).slice(0, 16)}</code></li>; })}</ol>
            </details>
          )}

          <section className={s.books}>
            <h2 className="display">What the number is for</h2>
            <p>The multiplying runs on people’s computers. Solana holds the one number all of them have to match.</p>
            <dl>
              <div><dt>Joining in</dt><dd>A holder’s computer folds its own copy of a seat up to this number before it takes a single call, so it doesn’t matter who the file came from. <Link href="/seat/">Take a seat</Link></dd></div>
              <div><dt>Swapping an expert</dt><dd>Nobody can slip in a cheaper one. If a single bit differs anywhere in the 1,024 seats, a different number comes out. <a href={account(chain?.model ?? 'ET2uKgUB3Y5LxBVP1srfh6z6HkpWazrq8PX4Ec6wNBeR')} target="_blank" rel="noopener noreferrer">See the model’s account</a></dd></div>
              <div><dt>Checking an answer</dt><dd>A holder’s computer does the same call again, and the two results have to match to the byte. We pay for that from {chain ? `$${(Number(chain.setAside) / 1e6).toFixed(2)} of USDC` : 'USDC'} we put in an account on Solana. <a href={account(TAB)} target="_blank" rel="noopener noreferrer">See what’s in it</a></dd></div>
            </dl>
          </section>

          <GlmFold />
        </div>
      </main>
      <Footer />
    </>
  );
}
const KEPT_WORDS = wordsOf(KEPT).length;
