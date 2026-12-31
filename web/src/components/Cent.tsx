'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inWallet } from '@/lib/byPhone';
import { cents, fresh, NO_USDC, open, payment, postOfPaid, unbroken, usdcHeld, watch, type Goes, type Opened, type Sealed, type Sold } from '@/lib/cent';
import { FLOOR, short } from '@/lib/floor';
import type { Dot } from '@/lib/ring';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { canSign, connect, signOnly, watchWallets, type Wallet } from '@/lib/wallets';
import { EXPERTS, LAYERS } from '@/lib/which';
import { AtlasRing } from './AtlasRing';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './Cent.module.css';

/** ask: nothing yet. work: it answers. sealed: the answer waits. pay: a wallet is asked. sent: Solana is asked. open: here it is. */
type At = 'ask' | 'work' | 'sealed' | 'pay' | 'sent' | 'open';

const n = (v: number) => v.toLocaleString('en-US');
const TRY = ['Why is the sky dark at night?', 'Name my cat. She steals socks.', 'Explain a black hole to a child.'];
const SEE = 'https://solscan.io/tx/';
const CODE = `import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { ExactSvmScheme } from '@x402/svm/exact/client';

const pay = wrapFetchWithPayment(fetch,
  new x402Client().register('solana:*', new ExactSvmScheme(signer)));

const answer = await pay('https://quorumchamber.com/pay/v1/chat/completions', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
});`;

/** Bars where the words are, as many as there are tokens and a little different for each answer. */
const bars = (seal: string, tokens: number) => Array.from({ length: Math.min(90, tokens) }, (_, i) => 1.1 + (parseInt(seal.slice((i * 2) % 62, ((i * 2) % 62) + 2), 16) / 255) * 3.1);

export function Cent() {
  const [at, setAt] = useState<At>('ask'), [q, setQ] = useState(''), [asked, setAsked] = useState(''), [line, setLine] = useState(0), [why, setWhy] = useState('');
  const [sealed, setSealed] = useState<Sealed | null>(null), [opened, setOpened] = useState<Opened | null>(null), [whole, setWhole] = useState(false), [wallets, setWallets] = useState<Wallet[]>([]), [looked, setLooked] = useState(false);
  const [till, setTill] = useState<Sold | null>(null), [closed, setClosed] = useState(false), [copied, setCopied] = useState(false), [apps, setApps] = useState<ReturnType<typeof inWallet> | null>(null), [lit, setLit] = useState(0), [words, setWords] = useState(0);
  const called = useRef(new Map<number, number>()), calls = useRef(0), stop = useRef<AbortController | null>(null), card = useRef<HTMLElement>(null);

  const read = useCallback(() => fetch(`${FLOOR}/v1/status`).then((r) => r.json()).then((d: { till?: Sold | null }) => { setTill(d.till ?? null); setClosed(!d.till); }, () => {}), []);
  useEffect(() => {
    void read();
    const off = watchWallets((w) => setWallets(w.filter(canSign))), t = setTimeout(() => setLooked(true), 700);
    return () => { off(); clearTimeout(t); stop.current?.abort(); };
  }, [read]);

  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || at === 'work' || at === 'pay' || at === 'sent') return;
    stop.current?.abort();
    const ac = (stop.current = new AbortController());
    called.current = new Map(); calls.current = 0;
    setAsked(question); setAt('work'); setLine(0); setWhy(''); setSealed(null); setOpened(null); setWhole(false); setLit(0); setWords(0);
    // On a phone the answer and the button that opens it are further down than the screen reaches.
    if (matchMedia('(max-width: 1023px)').matches) card.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const add = (seat: number, times = 1) => { called.current.set(seat, (called.current.get(seat) ?? 0) + times); calls.current += times; };
    let done = false;
    try {
      await watch(question, {
        queue: (d) => setLine(d.position),
        prefill: (d) => { setLine(0); d.heat.forEach((v, seat) => v && add(seat, v)); setLit((v) => v + 1); },
        token: (d) => { d.e.forEach((l, layer) => l.forEach((e) => add(layer * EXPERTS + e))); setWords(d.i); setLit((v) => v + 1); },
        sealed: (d) => { done = true; setSealed(d); setAt('sealed'); step('sealed'); },
        error: (d) => { throw new Error(d.message); },
      }, ac.signal);
      if (!done) throw new Error('The answer stopped on its way. Ask again.');
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      const m = (e as Error).message;
      setAt('ask'); setWhy(m ? `${m[0].toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? '' : '.'}` : 'The live model can’t be reached right now.');
    }
  };

  /** A question can come with the address, from a phone's browser into the wallet that is going to pay. */
  const start = useRef(ask);
  start.current = ask;
  useEffect(() => { const from = new URLSearchParams(window.location.search).get('q')?.slice(0, 600); if (from && till) { setQ(from); void start.current(from); window.history.replaceState(null, '', window.location.pathname); } }, [!!till]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (asked && matchMedia('(pointer: coarse)').matches) setApps(inWallet(`${window.location.origin}/settle/?q=${encodeURIComponent(asked)}`, window.location.origin)); }, [asked]);

  const pay = async (w: Wallet) => {
    if (!sealed || at !== 'sealed') return;
    setAt('pay'); setWhy('');
    try {
      const who = await connect(w), now = await fresh(sealed.quorum.seal), have = await usdcHeld(who.account.address, now.accepts[0].asset);
      if (have !== null && have < BigInt(now.accepts[0].amount)) { setAt('sealed'); setWhy(NO_USDC); step('nousdc'); return; }
      const signed = await signOnly(who, await payment(now.accepts[0], who.account.address));
      setAt('sent');
      const got = await open(now.accepts[0], signed);
      setWhole(await unbroken(got));
      setOpened(got); setAt('open'); step('opened');
      void read();
    } catch (e) {
      const m = (e as Error).message ?? '';
      setAt('sealed');
      setWhy(/reject|denied|cancel/i.test(m) ? 'You closed the wallet, so nothing was paid.' : /enough USDC/i.test(m) ? NO_USDC : m || 'The wallet didn’t sign.');
    }
  };

  const dot = useMemo<Dot>(() => (i, room) => { const c = called.current.get(i); return c ? { r: room * Math.min(1.25, 0.55 + Math.sqrt(c) * 0.09), color: spectrumRgba((i % EXPERTS) / (EXPERTS - 1), 1) } : { r: room * 0.36, color: 'rgba(206, 224, 255, 0.16)' }; }, [lit, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const goes: Goes[] = opened?.quorum.receipt.paid ?? sealed?.quorum.goes_to ?? [], holders = goes.filter((g) => g.calls_checked !== undefined), tx = opened?.quorum.receipt.transaction, fine = goes.some((g) => Number(g.micro) % 100 !== 0) ? 3 : 2;
  const answer = opened?.choices[0].message.content ?? '', copy = () => void navigator.clipboard?.writeText(CODE).then(() => setCopied(true), () => {});
  const says = why || (at === 'work' ? (line ? `${line} in line before you` : words ? `Word ${n(words)}. ${n(calls.current)} calls so far` : 'It reads your question') : at === 'sealed' ? 'The answer is ready. It opens for a cent' : at === 'pay' ? 'Your wallet asks you' : at === 'sent' ? 'Solana is settling it' : at === 'open' ? (whole ? 'These are the words that were sealed before you paid' : 'These words don’t match the seal. Keep the transaction and tell us on X') : closed ? 'The till is closed right now. The live chamber still answers for free' : 'Nothing is charged until there’s an answer');

  return (
    <>
      <Came to="cent" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Settled on Solana.</Words></span> <span className="lit"><Words>Split by who checked.</Words></span></h1>
            <p className="lede">Ask an open AI. It answers first, and the answer stays sealed. A cent of USDC opens it, and in that same Solana transaction 90% of the cent goes to the holders whose computers checked the work.</p>
          </header>
          <div className={s.room}>
            <section className={s.card} ref={card}>
              <form className={s.ask} onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask it something" aria-label="Your question" maxLength={600} autoComplete="off" enterKeyHint="send" />
                <button type="submit" className="btn btn-primary" disabled={closed || at === 'work' || at === 'pay' || at === 'sent'}>{at === 'ask' || at === 'work' ? 'Ask' : 'Ask again'}</button>
              </form>
              <p className={s.says} role="status" data-bad={!!why || (at === 'open' && !whole) || undefined}>{says}</p>
              <div className={s.answer} data-at={at}>
                {at === 'ask' ? (
                  <div className={s.tries}>{TRY.map((t) => <button key={t} type="button" onClick={() => { setQ(t); void ask(t); }} disabled={closed}>{t}</button>)}</div>
                ) : at === 'open' ? (
                  <><p className={s.q}>{asked}</p><p className={s.words}>{answer.trim().split(/(\s+)/).map((w, i) => (/\S/.test(w) ? <span key={i} style={{ animationDelay: `${Math.min(1200, i * 14)}ms` }}>{w}</span> : w))}</p></>
                ) : (
                  <><p className={s.q}>{asked}</p><p className={s.bars} aria-hidden="true">{(sealed ? bars(sealed.quorum.seal, sealed.quorum.tokens) : bars('5e'.repeat(32), words)).map((w, i) => <i key={i} style={{ width: `${w}ch` }} />)}</p></>
                )}
              </div>
              {(at === 'sealed' || at === 'pay' || at === 'sent') && (
                <div className={s.pay}>
                  {wallets.length ? wallets.map((w) => (
                    <button key={w.name} type="button" className="btn btn-primary" disabled={at !== 'sealed'} onClick={() => void pay(w)}><img src={w.icon} alt="" width={18} height={18} />{at === 'sent' ? 'Settling' : at === 'pay' ? 'Sign in your wallet' : `Open it for 1¢ with ${w.name}`}</button>
                  )) : looked && (apps ? <><a className="btn btn-primary" href={apps.phantom}>Open in Phantom</a><a className="btn btn-ghost" href={apps.solflare}>Open in Solflare</a><p className={s.none}>Your question goes along and is answered there.</p></> : <p className={s.none}>This browser has no Solana wallet. Open the page in one that does.</p>)}
                  <p className={s.fee}>The wallet needs a cent of USDC and no SOL. We cover the network fee.</p>
                </div>
              )}
              {sealed && <p className={s.seal}><span>Sealed as</span> <code>{sealed.quorum.seal}</code></p>}
            </section>
            <aside className={s.side}>
              <div className={s.ring}><AtlasRing rings={LAYERS} per={EXPERTS} seat={null} choose={() => {}} dot={dot} label={`The model’s 1,024 seats. ${n(called.current.size)} of them worked on this answer.`} />
                <p className={s.mid}><b className="num">{called.current.size ? n(called.current.size) : '1,024'}</b>{called.current.size ? 'seats worked on it' : 'seats'}</p>
              </div>
              <h2 className={s.where}>{tx ? 'Where your cent went' : 'Where the cent goes'}</h2>
              <ul className={s.goes} data-paid={!!tx || undefined}>
                {sealed ? goes.map((g) => (
                  <li key={g.wallet}><div><b>{g.calls_checked !== undefined ? short(g.wallet, 4) : 'Quorum'}</b><span>{g.calls_checked !== undefined ? `checked ${n(g.calls_checked)} calls` : holders.length ? 'answered first, pays the fee' : 'answered it'}</span></div><strong className="num">{cents(g.micro, fine)}</strong></li>
                )) : <><li><div><b>Holders</b><span>who check the answer</span></div><strong className="num">0.90¢</strong></li><li><div><b>Quorum</b><span>answers first, pays the fee</span></div><strong className="num">0.10¢</strong></li></>}
              </ul>
              {tx ? <div className={s.acts}><a className="btn btn-ghost" href={`${SEE}${tx}`} target="_blank" rel="noopener noreferrer">See it on Solana</a><a className="btn btn-ghost" href={postOfPaid(asked, holders.length)} target="_blank" rel="noopener noreferrer" onClick={() => step('paidpost')}>Post it on X</a></div> : sealed && !holders.length ? <p className={s.empty}>No holder was seated for this one, so the 90% had nobody to go to. <Link className="link" href="/seat/">Take a seat</Link> and it goes to you.</p> : null}
            </aside>
          </div>
          {till && till.answers > 0 && (
            <section className={s.sold}>
              <h2 className="display">{n(till.answers)} {till.answers === 1 ? 'answer' : 'answers'} paid for on Solana</h2>
              <ul>{till.last.slice(0, 6).map((r) => <li key={r.transaction}><a href={`${SEE}${r.transaction}`} target="_blank" rel="noopener noreferrer"><code>{short(r.transaction, 8)}</code></a><span>{n(r.calls)} calls</span><span>{r.ours ? 'bought by us' : r.payer ? `bought by ${short(r.payer, 4)}` : ''}</span><span>{r.paid.length ? `${cents(r.paid.reduce((v, p) => v + Number(p.micro), 0))} to ${r.paid.length === 1 ? 'one holder' : `${r.paid.length} holders`}` : 'nobody was seated'}</span></li>)}</ul>
            </section>
          )}
          <section className={s.agents}>
            <div>
              <h2 className="display">Your agent can buy one too</h2>
              <p>The address speaks x402, the way agents pay for things over plain HTTP, and it takes and gives OpenAI’s chat format. There’s no account to open and no key to ask for. A wallet with some USDC is enough.</p>
              <p>From a terminal it is one line, with a wallet file that holds some USDC: <code>npx quorumchamber ask --pay &quot;your question&quot; --wallet id.json</code>. It won’t sign for more than five cents, and the wallet needs no SOL.</p>
              <p>What answers today is OLMoE 7B, small enough to run live. GLM-5.2 is cut up the same way, into 19,200 seats, and those are what Quorum is for.</p>
            </div>
            <figure className={s.code}><pre><code>{CODE}</code></pre><button type="button" className="btn btn-ghost" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></figure>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
