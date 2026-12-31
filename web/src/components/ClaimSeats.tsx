'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { b58encode } from '@/lib/b58';
import { brand, tradeUrl } from '@/lib/brand';
import { inWallet } from '@/lib/byPhone';
import { AHEAD, LIVE, aheadOf, liveOf } from '@/lib/live';
import { mayLight } from '@/lib/lit';
import { DEMO_MODEL, OPEN_MODEL, walletKey } from '@/lib/chain';
import { allowed, ENOUGH, landed, most, pick, places, prepare, standing, type Places, type Standing } from '@/lib/claim';
import { getHolders, takenBy, type Holders } from '@/lib/floor';
import { seatXY, type Geometry } from '@/lib/hemi';
import { OFF, collect, resume, serving } from '@/lib/serving';
import { step } from '@/lib/step';
import { spectrumRgba } from '@/lib/spectrum';
import { getSubjects, leaning, slug, spoken, type Subjects } from '@/lib/subjects';
import { canServe, ownKey, serveFor } from '@/lib/tabKey';
import { connect, signAndSend, watchWallets, type Connected, type Wallet } from '@/lib/wallets';
import { ScanToSign } from './ScanToSign';
import { TabServe } from './TabServe';
import { Words } from './Words';
import s from './ClaimSeats.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const sol = (lamports: number) => (lamports < 100_000 ? 'under 0.0001 SOL' : `${(lamports / 1e9).toFixed(4)} SOL`);
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
const START = 8;
/** More than a tab holds is work for a machine of its own: lib/live.ts says how much that is for each model. */
const TAB_MOST = Math.max(...LIVE.map((m) => m.tab));
const MODELS: readonly (readonly [number, string])[] = [...LIVE.map((m) => [m.id, m.label] as const), ...AHEAD.map((m) => [m.id, m.label] as const), [OPEN_MODEL, 'Practice']];
const THREE = MODELS.length > 2;
/** The model a link asks for: one that answers on a floor of ours, or one that is held ahead of its floor. */
const asks = (q: URLSearchParams) => liveOf(Number(q.get('model') ?? NaN)) ?? aheadOf(Number(q.get('model') ?? NaN));
/** A key that lives in a browser gets no more SOL than its first payouts need: it goes with the browser's data. */
const TAB_FEE = BigInt(ENOUGH);

type Phase = { at: 'idle' } | { at: 'sign' } | { at: 'wait' } | { at: 'done'; sig: string; seats: number[] };

/** "40-47" the way the terminal writes it. */
function ranges(seats: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < seats.length; i++) {
    const from = seats[i];
    while (seats[i + 1] === seats[i] + 1) i++;
    out.push(from === seats[i] ? `${from}` : `${from}-${seats[i]}`);
  }
  return out.join(', ');
}

/** The same page, opened at this box: a wallet's own browser starts at the top, and this is far down it. */
const straight = (url: string) => {
  if (!url) return url;
  const u = new URL(url);
  u.searchParams.set('claim', '');
  u.hash = '';
  return u.href;
};

const declined = (e: unknown) => /reject|declin|denied|cancel/i.test((e as Error)?.message ?? '') || (e as { code?: number })?.code === 4001;

const QUIET = 'rgba(206, 224, 255, 0.17)', TAKEN = 'rgba(206, 224, 255, 0.62)';

function Map({ st, mine, fans, taken, model }: { st: Standing | null; mine: number[]; fans: number[]; taken: ReadonlySet<number>; model: number }) {
  const live = liveOf(model) ?? aheadOf(model), perRing = st?.perRing ?? live?.perRing ?? 16, rings = (st?.total ?? live?.seats ?? 80) / perRing, lit = new Set(mine), warm = new Set(fans), r = rings > 32 ? 1.35 : rings > 8 ? 2.6 : 5;
  const g: Geometry = { cx: 300, cy: 292, r0: rings > 32 ? 122 : rings > 8 ? 128 : 136, r1: rings > 8 ? 290 : 284, rings, perRing };
  return (
    <svg viewBox="0 0 600 306" role="img" aria-label={mine.length ? `${mine.length} of ${st?.total} seats chosen: ${ranges(mine)}` : `${rings * perRing} seats, ${taken.size ? `${taken.size} of them taken, ` : ''}none chosen`}>
      {Array.from({ length: rings * perRing }, (_, i) => {
        const [x, y] = seatXY(g, Math.floor(i / perRing), i % perRing), on = lit.has(i), hue = (i % perRing) / (perRing - 1);
        return <circle key={i} cx={x.toFixed(2)} cy={y.toFixed(2)} r={on ? r * 1.5 : warm.has(i) ? r * 1.25 : r} style={{ fill: on ? spectrumRgba(hue) : warm.has(i) ? spectrumRgba(hue, 0.75) : taken.has(i) ? TAKEN : QUIET }} />;
      })}
    </svg>
  );
}

export function ClaimSeats({ mint, ticker }: { mint: string; ticker: string }) {
  const [open, setOpen] = useState(brand.joinLive);
  const [where, setWhere] = useState<'here' | 'other'>('here');
  const [model, setModel] = useState<number>(DEMO_MODEL);
  const live = liveOf(model), ahead = aheadOf(model);
  const [able, setAble] = useState<boolean | null>(null);
  const [phone, setPhone] = useState(false), [sent, setSent] = useState(false);
  /** The phone's own share sheet reaches a computer by AirDrop, mail or a note to oneself. Without one, the address is copied. */
  const toComputer = async () => {
    const url = `${location.origin}/seat/#claim`;
    step('send');
    if (navigator.share) return void navigator.share({ url }).catch(() => {});
    await navigator.clipboard.writeText(url).then(() => { setSent(true); window.setTimeout(() => setSent(false), 1800); }, () => {});
  };
  /** The machine this page claims for is a tab that showed its code. */
  const [forTab, setForTab] = useState(false);
  /** Wallets answer at once or a moment later. After that, a computer without one offers the phone. */
  const [looked, setLooked] = useState(false);
  const [scan, setScan] = useState(false);
  const [own, setOwn] = useState('');
  const [machine, setMachine] = useState('');
  const tab = useSyncExternalStore(serving.watch, serving.get, () => OFF);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [who, setWho] = useState<Connected | null>(null);
  const [st, setSt] = useState<Standing | null>(null);
  const [count, setCount] = useState(START);
  const [ready, setReady] = useState<{ cost: number; fee: bigint } | null>(null);
  const [why, setWhy] = useState('');
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const [link, setLink] = useState('');
  /** A seat of the live demo's model picked on the map. */
  const [asked, setAsked] = useState<number | null>(null);
  /** What the seats should be called for, by the subject's name in a link. */
  const [like, setLike] = useState('');
  const [is, setIs] = useState<Subjects | null>(null);
  /** Whether the node on the other machine can serve the live demo's model. Its own link says so. */
  const [demoThere, setDemoThere] = useState(brand.nodeDemo);
  /** Who sits where in the live demo's model, from the floor. Without it the page still claims. */
  const [room, setRoom] = useState<Holders | null>(null);
  const at = useRef<Places | null>(null);
  /** A signature that failed says why until something is changed: the price is worked out again right after it. */
  const failed = useRef(false);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search), given = q.get('node') ?? '', byTab = !!given && q.has('tab'), seat = q.get('seat') ?? '', wants = asks(q), demo = given ? !!wants : brand.nodeDemo;
    // A link with no model in it comes from a node before 0.1.6, which only looks for seats of the practice model.
    if (/^\d{1,4}$/.test(seat) && Number(seat) < 1024) setAsked(Number(seat));
    setLike(q.get('subject') ?? '');
    getSubjects().then(setIs, () => {});
    if (wants) { setModel(wants.id); if (aheadOf(wants.id)) setWhere('other'); }
    setLink(window.location.href);
    setPhone(window.matchMedia('(pointer: coarse)').matches);
    setDemoThere(demo);
    if (given) { setMachine(given); setWhere('other'); setForTab(byTab); if (!byTab && !demo) setModel(OPEN_MODEL); setOpen(true); }
    void canServe().then((ok) => { setAble(ok); if (byTab) return; if (!ok) { setWhere('other'); if (!demo) setModel(OPEN_MODEL); } else if (serving.get().at === 'off') void resume(mint); });
    const timer = setTimeout(() => setLooked(true), 700), stop = watchWallets(setWallets);
    return () => { clearTimeout(timer); stop(); };
  }, [mint]);
  useEffect(() => {
    setRoom(null);
    if (!live) return;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12_000);
    getHolders('', ctl.signal, live.floor).then((r) => { if (!ctl.signal.aborted) setRoom(r); }, () => {});
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [live]);
  // The section is drawn after the page, so the browser's own jump to #claim finds nothing.
  useEffect(() => { if (open && (window.location.hash === '#claim' || new URLSearchParams(window.location.search).has('claim'))) box.current?.scrollIntoView(); }, [open]);
  useEffect(() => {
    if (!open || !box.current) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { step(window.matchMedia('(pointer: coarse)').matches ? 'look-phone' : 'look'); io.disconnect(); } }, { rootMargin: '-30% 0px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [open]);

  const here = where === 'here', byBrowser = here || forTab, address = here ? own : machine;
  const key = useMemo(() => walletKey(address), [address]);
  const nodeKey = key ? address.trim() : '';
  const can = st ? Math.min(most(st), byBrowser && live ? (here && phone ? live.phone : live.tab) : Infinity) : 0;
  const first = model === DEMO_MODEL ? asked : null, shut = first !== null && !!st && !allowed(st).includes(first);
  const subject = model === DEMO_MODEL && is ? is.names.findIndex((v) => slug(v) === like) : -1;
  const fans = useMemo(() => (is && subject >= 0 ? leaning(is, subject) : []), [is, subject]);
  const taken = useMemo(() => (room && live ? takenBy(room, who?.account.address) : new Set<number>()), [room, live, who]);
  const seats = useMemo(() => (st && who && can > 0 ? pick(st, who.account.publicKey, Math.min(count, can), first, fans, taken) : []), [st, who, can, count, first, fans, taken]);
  const keen = fans.length ? seats.filter((x) => fans.includes(x)).length : 0;
  const fee = !st ? 0n : byBrowser && st.fee > TAB_FEE ? TAB_FEE : st.fee;
  const same = !!st?.node && b58encode(st.node.nodeKey) === nodeKey && ranges(st.node.seats) === ranges(seats);

  const read = useCallback(async (c: Connected, k: Uint8Array) => {
    failed.current = false;
    setWhy('');
    try {
      at.current = await places(c.account.publicKey, mint, model);
      const now = await standing(c.account.publicKey, k, at.current);
      setSt(now);
      if (most(now) === 0) step('short');
      setCount((v) => Math.max(1, Math.min(now.node?.seats.length || v, most(now), TAB_MOST)));
    } catch {
      setWhy('Solana did not answer just now. Try again in a moment.');
    }
  }, [mint, model]);

  useEffect(() => { if (who && key) void read(who, key); else setSt(null); }, [who, key, read]);

  // What the signature would cost, tried on the chain without sending it.
  useEffect(() => {
    setReady(null);
    if (!st || !who || !key || !seats.length || same || phase.at !== 'idle') return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      prepare(at.current!, { wallet: who.account.publicKey, nodeKey: key, seats, total: st.total, now: st.node, fee }, st.lamports, ctl.signal).then(
        (r) => { setReady({ cost: r.cost, fee: r.fee }); if (!failed.current) setWhy(''); },
        (e) => { if (!ctl.signal.aborted) setWhy((e as Error).message); });
    }, 350);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [st, who, key, seats, same, phase.at, fee]);

  const pickWallet = async (w: Wallet) => {
    if (here) mayLight();
    setWhy('');
    try {
      const c = await connect(w);
      if (here && !own) setOwn((await ownKey()).address);
      setWho(c);
      step('wallet');
    } catch (e) {
      setWhy(declined(e) ? `${w.name} was not connected. Nothing was signed.` : `${w.name} did not connect. Unlock it and try again.`);
    }
  };

  const elsewhere = here && tab.at !== 'off' && tab.at !== 'moved' && tab.model !== model && tab.seats.length > 0;

  const claim = async () => {
    if (!st || !who || !key) return;
    const want = seats;
    if (here) mayLight();
    step('sign');
    failed.current = false;
    setWhy('');
    setPhase({ at: 'sign' });
    try {
      // What the seats of the other model still have waiting is paid out before this browser leaves them.
      if (elsewhere) await collect();
      const { tx } = await prepare(at.current!, { wallet: who.account.publicKey, nodeKey: key, seats: want, total: st.total, now: st.node, fee }, st.lamports);
      const sent = await signAndSend(who, tx);
      setPhase({ at: 'wait' });
      const sig = await landed(sent);
      if (here) { await serveFor(who.account.address, model); void resume(mint, true); }
      // The floor looks for the new holder now, so the computer that waits hears of it sooner.
      if (forTab && live) void getHolders(who.account.address, undefined, live.floor).catch(() => {});
      setPhase({ at: 'done', sig, seats: want });
      // On a phone the box that shows the seats at work is above the screen by now.
      if (here && phone) window.setTimeout(() => box.current?.querySelector('[data-at]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 900);
      step('claimed');
    } catch (e) {
      failed.current = true;
      setPhase({ at: 'idle' });
      step(declined(e) ? 'no' : 'fail');
      setWhy(declined(e) ? 'You declined it, so nothing was sent.' : (e as Error).message);
    }
  };

  /** The address follows the model too. The live demo's needs no word: it is what the page opens on. */
  const turn = (to: number) => {
    const u = new URL(window.location.href);
    if ((liveOf(to) || aheadOf(to)) && to !== DEMO_MODEL) u.searchParams.set('model', String(to)); else if (!u.searchParams.has('node')) u.searchParams.delete('model');
    history.replaceState(null, '', u);
    setLink(u.href);
  };

  /** The address follows the choice, so a phone or a wallet's own browser opens on the same seats. */
  const lean = (to: string) => {
    const u = new URL(window.location.href);
    u.searchParams.delete('seat');
    if (to) u.searchParams.set('subject', to); else u.searchParams.delete('subject');
    history.replaceState(null, '', u);
    setLink(u.href);
    setLike(to);
    setAsked(null);
    setPhase({ at: 'idle' });
  };

  if (!open) return null;
  const busy = phase.at === 'sign' || phase.at === 'wait', done = phase.at === 'done' ? phase : null;
  const apps = inWallet(straight(link), brand.site);
  const canScan = here && able === true && !phone && !!live && !who, scanning = canScan && (scan || (looked && !wallets.length));
  // Until there is a wallet here, choosing a number and claiming would be dead controls.
  const quiet = scanning || (phone && !who && !wallets.length);
  const lit = done ? done.seats : seats.length ? seats : tab.model === model ? tab.seats : [];
  const free = !lit.length && !fans.length && !who && room && live ? room.seats - taken.size : null;

  // On a phone the wallet comes first and the rest is folded away: the one thing to do was two screens down.
  const brief = phone && here && !forTab;
  const picked = first !== null && !done && (
        <p className={s.first}>
          <span>{shut ? `Seat ${n(first)} is on the front bench, which needs ${n(st!.frontMin)} ${ticker}.` : <>Starting with seat <b className="num">{n(first)}</b>, the one you picked.</>}</span>
          <button type="button" onClick={() => setAsked(null)} disabled={busy}>Any seat</button>
        </p>
      );
  const runPart = forTab ? (
      <div className={s.part}>
        <p className={s.label}>Where the seats run</p>
        <p className={s.run}>In the tab you scanned</p>
        <p className="note">{key ? <>It should show the key <span className={s.key}>{short(nodeKey)}</span> too. Sign only for a computer that is yours.</> : 'This link is missing its key. Scan the code again.'}</p>
      </div>
    ) : (
    <div className={s.part}>
      <fieldset className={s.where} disabled={busy}>
        <legend className={s.label}>Where the seats run</legend>
        {([['here', 'This browser'], ['other', 'Another computer']] as const).map(([v, name]) => (
          <label key={v}><input type="radio" name="claim-where" checked={where === v} disabled={v === 'here' && (able === false || !!ahead)} onChange={() => { setWhere(v); if (v === 'other' && !demoThere) setModel(OPEN_MODEL); setPhase({ at: 'idle' }); if (v === 'here' && who) void ownKey().then((k) => setOwn(k.address)); }} />{name}</label>
        ))}
      </fieldset>
      {here ? (<>
        <p className="note">{phone ? 'On a phone, seats answer only while this page is on screen. For seats that stay on, open this page on a computer and scan its code with this phone.' : 'Your seats answer while this tab stays open. It signs with a key of its own, made in this browser, and is never given your wallet’s.'}</p>
      </>) : (<>
      {able === false && <p className="note">This browser can’t keep a signing key, so it can’t hold seats itself. A current Chrome, Safari or Firefox can.</p>}
      <label htmlFor="claim-node" className={s.second}>Your machine’s key</label>
      <input id="claim-node" value={machine} onChange={(e) => { setMachine(e.target.value); setPhase({ at: 'idle' }); }} placeholder="The address quorum join prints" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} aria-describedby="claim-node-note" />
      <p id="claim-node-note" className="note">{machine && !key ? 'That is not a key. It is 32 to 44 letters and digits.' : key ? <>Your terminal should show <span className={s.key}>{short(nodeKey)}</span> too. Claim only for a machine you run.</> : ahead ? `Run npx quorumchamber join --model ${ahead.id} there. The link it prints fills this in.` : 'Run quorum join there. The link it prints fills this in.'}</p>
      </>)}
    </div>
    );
  const modelPart = (
    <div className={s.part}>
      {forTab ? <><p className={s.label}>Model</p><p className={s.run}>{live?.label}</p></> : <fieldset className={`${s.where} ${MODELS.length === 4 ? s.four : THREE ? s.three : ''}`} disabled={busy}>
        <legend className={s.label}>Model</legend>
        {MODELS.map(([v, name]) => (
          <label key={v}><input type="radio" name="claim-model" checked={model === v} disabled={v !== OPEN_MODEL && !here && !demoThere} onChange={() => { setSt(null); setModel(v); if (aheadOf(v)) setWhere('other'); turn(v); setPhase({ at: 'idle' }); }} />{name}</label>
        ))}
      </fieldset>}
      <p className="note">
        {ahead
          ? <>{ahead.maker}’s open model, in {n(ahead.seats)} seats, open to claim on Solana. Your machine reads about {ahead.readMB} MB of the model’s own published files for each seat, keeps {ahead.keptMB} MB in memory and checks it against the root on Solana before it serves. No floor calls these seats yet, so they are held ahead: calls, and pay for them, start when the floor for {ahead.label} runs.</>
          : live
          ? <>{model === DEMO_MODEL ? <>OLMoE 7B, the model that answers on <Link href="/live/">the live page</Link>.</> : `Z.ai’s open model, in ${n(live.seats)} seats.`} While your seat is on, the calls it gets on our machines come to you too, and you have to get the same bytes.{live.reads && ' When nobody has a question, the model reads a book, so there is work anyway.'} We pay for all of it, up to {live.daily} a day for every holder together.{!byBrowser && ` The node on the other computer has to be ${live.since} or newer.`}</>
          : here || demoThere ? 'toy-moe-80, 80 very small seats that run the whole path. Our own machine answers for it too, and nobody pays for calls to it yet.' : 'toy-moe-80, 80 very small seats that run the whole path. The node that made this link holds only these. For the live demo’s model, run npm install -g quorumchamber on that computer and then quorum join again.'}
      </p>
      {model === DEMO_MODEL && is && !done && (
        <div className={s.like}>
          <label htmlFor="claim-like">Seats that lean toward</label>
          <select id="claim-like" value={subject >= 0 ? like : ''} onChange={(e) => lean(e.target.value)} disabled={busy}>
            <option value="">Anything</option>
            {is.names.map((v) => <option key={v} value={slug(v)}>{v}</option>)}
          </select>
        </div>
      )}
      {model === DEMO_MODEL && first === null && !done && where !== 'other' && <p className="note">Not sure which? <Link className="link" href="/which/">Write one line about yourself</Link> and the model picks one for you.</p>}
      {!brief && picked}
    </div>
  );
  const walletPart = (
    <div className={s.part}>
      <p className={s.label}>Wallet that holds {ticker}</p>
      {who ? (
        <p className={s.who}>
          <img src={who.wallet.icon} alt="" width={22} height={22} />
          <span className="mono">{short(who.account.address)}</span>
          <span className={s.held}>{st ? `${n(st.held)} ${ticker}` : 'Reading'}</span>
          <button type="button" onClick={() => { setWho(null); setPhase({ at: 'idle' }); }} disabled={busy}>Change</button>
        </p>
      ) : scanning ? (
        <ScanToSign mint={mint} tab={tab} live={live!} seat={first} subject={subject >= 0 ? like : ''} back={wallets.length ? () => setScan(false) : null} />
      ) : wallets.length ? (
        <div className={s.wallets}>
          {wallets.map((w) => (
            <button key={w.name} type="button" className={`btn ${brief ? 'btn-primary' : 'btn-ghost'}`} onClick={() => void pickWallet(w)} disabled={here ? !able : !key}>
              <img src={w.icon} alt="" width={20} height={20} />{brief && 'Connect '}{w.name}
            </button>
          ))}
          {canScan && <button type="button" className={s.other} onClick={() => setScan(true)}>Sign on a phone</button>}
        </div>
      ) : (
        phone ? (
          <div className={s.apps}>
            <a className="btn btn-primary" href={apps.phantom} onClick={() => step('app')}>Open in Phantom</a>
            <a className="btn btn-ghost" href={apps.solflare} onClick={() => step('app')}>Open in Solflare</a>
            <p className="note">This page opens there, at this same spot. Choose how many seats and sign once. Each takes 1,000 {ticker}, which stay in your wallet. <a href={tradeUrl(mint)}>Get {ticker}</a></p>
          </div>
        ) : <p className={s.none}>{looked ? 'No Solana wallet in this browser. Open this page where yours is.' : 'Looking for a wallet.'}</p>
      )}
    </div>
  );
  const seatsPart = !quiet && <>
    <div className={s.part}>
      <label htmlFor="claim-count">Seats</label>
      <div className={s.slider}>
        <input id="claim-count" className="range" style={{ '--at': can < 2 ? 0 : (Math.min(count, can) - 1) / (can - 1) } as React.CSSProperties} type="range" autoComplete="off" min={1} max={Math.max(2, can)} value={Math.min(count, Math.max(1, can))} onChange={(e) => { failed.current = false; setCount(Number(e.target.value)); setPhase({ at: 'idle' }); }} disabled={can < 2 || busy} />
        <output className="num">{seats.length || '0'}</output>
      </div>
      <p className="note">
        {!st ? 'One seat for every 1,000 held. The tokens stay in your wallet.'
          : can === 0 ? <>One seat needs {n(st.perSeat)} {ticker}, and this wallet holds {n(st.held)}. <a href={tradeUrl(mint)}>Get {ticker}</a></>
            : `Seats ${ranges(seats)}${keen && is ? `, ${keen < seats.length ? `${n(keen)} of them ` : keen > 1 ? 'all ' : ''}called most for ${spoken(is.names[subject])}` : ''}, backed by ${n(seats.length * st.perSeat)} ${ticker} that stay in your wallet.${live ? ` ${here ? 'This browser' : 'Your computer'} reads ${n(Math.round(seats.length * live.readMB))} MB once and keeps ${live.kept} of it.` : ''}`}
      </p>
      {!!live?.aDay && st && seats.length > 0 && <p className={s.yours}>Use {seats.length === 1 ? 'it' : 'them'} yourself: <b className="num">{n(Math.floor((live.aDay * seats.length) / st.total))} tokens a day</b> in your own apps, ahead of everybody without a seat.</p>}
    </div>
    <div className={s.end} aria-live="polite">
      {done ? (
        <p className={s.done}>
          <b>{done.seats.length === 1 ? 'The seat is yours.' : `${n(done.seats.length)} seats are yours.`}</b>
          {here ? (live ? 'This tab reads their weights and then answers for them. Keep it open. ' : 'This tab is answering for them now. Keep it open. ') : forTab ? 'Your computer reads their weights and starts answering within a minute. You can put the phone away. ' : live ? 'Your terminal reads their weights and starts serving them by itself. ' : 'Your terminal starts serving them in about ten seconds. '}<a href={`https://explorer.solana.com/tx/${done.sig}`}>See the claim on Solana</a>
        </p>
      ) : (
        <>
          <button type="button" className="btn btn-primary" onClick={() => void claim()} disabled={busy || !ready || same}>
            {phase.at === 'sign' ? 'Sign in your wallet' : phase.at === 'wait' ? 'Waiting for Solana' : same ? 'Already yours' : seats.length ? `Claim ${n(seats.length)} ${seats.length === 1 ? 'seat' : 'seats'}` : 'Claim seats'}
          </button>
          <p className={`note ${why ? s.bad : ''}`} role={why ? 'alert' : undefined}>
            {why || (ready && st
              ? `Costs ${sol(ready.cost)} once${ready.fee > 0n ? `, ${+(Number(ready.fee) / 1e9).toFixed(4)} of it left with ${here ? 'this browser’s' : forTab ? 'your computer’s' : 'your machine’s'} key to pay for payouts` : ''}.${fee > 0n && ready.fee < ENOUGH ? ' Send that key about 0.005 SOL before its first payout.' : ''}`
              : 'You sign once. Nothing is staked, locked or approved for later.')}
          </p>
        </>
      )}
    </div>
    </>;

  return (
    <section id="claim" ref={box} className={`wrap ${s.block}`}>
      <div className={s.intro}>
        <p className="kicker">Claim from your wallet</p>
        {forTab ? <>
          <h2 className="display"><Words>Sign here,</Words> <span className="lit"><Words>it runs there.</Words></span></h2>
          <p className="lede">The tab on your computer is waiting. Choose how many seats and sign once, and it starts answering for them.</p>
        </> : <>
        <h2 className="display"><Words>Open a tab,</Words> <span className="lit"><Words>hold a seat.</Words></span></h2>
        <p className="lede">{brief ? `${quiet ? 'Open this page in your wallet, choose' : 'Choose'} how many seats and sign once. Your phone answers for them, with nothing to install, and you use the model ahead of everybody without a seat.` : <>Choose how many seats and sign once, here or on your phone. This tab starts answering for them, with nothing to install, and gives you a key to use the model in your own apps. For a machine that stays on day and night, run <code>quorum join</code> there and claim for it here.</>}</p>
        </>}
      </div>
      <TabServe t={tab} ticker={ticker} />
      <div className={`panel ${s.box} ${brief && quiet ? s.start : ''}`}>
        <div className={s.left}>
          {brief ? <>
            {!!picked && <div className={s.part}>{picked}</div>}
            {walletPart}
            {quiet && (
              <div className={s.part}>
                <p className={`${s.run} ${s.ask}`}>No wallet on this phone?</p>
                <div className={s.apps}>
                  <Link className="btn btn-ghost" href="/sit/">Try a seat first</Link>
                  <button type="button" className="btn btn-ghost" onClick={() => void toComputer()}>{sent ? 'Link copied' : 'Send to computer'}</button>
                  <p className="note">Trying one takes a minute and no wallet. A computer can keep your seats on all day.</p>
                </div>
              </div>
            )}
            {seatsPart}
            <p className={`note ${s.pay}`}>{live ? `We pay for the calls your seats answer, in USDC, up to ${live.daily} a day for every holder together.` : 'Nobody pays for calls to the practice model yet.'} On a phone, seats answer only while this page is on screen.</p>
            <details className={s.more}>
              <summary>More choices</summary>
              {runPart}
              {modelPart}
            </details>
          </> : <>
            {runPart}
            {modelPart}
            {walletPart}
            {seatsPart}
          </>}
        </div>
        <figure className={s.fig}>
          <div className={s.dial}>
          <Map st={st} mine={lit} fans={done ? [] : fans} taken={taken} model={model} />
          <figcaption>
            <b className="num">{free !== null ? n(free) : lit.length || (is && fans.length) || 0}</b>
            <span>{!lit.length && is && fans.length ? `seats for ${spoken(is.names[subject])}` : `of ${n(st?.total ?? live?.seats ?? ahead?.seats ?? 80)} seats${free !== null ? ' open' : ''}`}</span>
          </figcaption>
          </div>
          {taken.size > 0 && <p className={s.legend}><i />{n(taken.size)} already {taken.size === 1 ? 'has' : 'have'} a holder</p>}
        </figure>
      </div>
      {elsewhere && !done && <p className={`note ${s.after}`}>This browser answers for one model at a time. Claiming here makes it leave its {n(tab.seats.length)} seats of the other one, which stay yours on Solana.</p>}
      {st?.node && st.node.seats.length > 0 && !done && !same && (
        <p className={`note ${s.after}`}>This wallet already holds seats {ranges(st.node.seats)} on {b58encode(st.node.nodeKey) === nodeKey ? (here ? 'this browser' : 'this machine') : `the machine ${short(b58encode(st.node.nodeKey))}`}. Claiming replaces them with the ones above{b58encode(st.node.nodeKey) === nodeKey ? '' : `, and ${here ? 'this browser' : 'the new machine'} serves them instead`}.</p>
      )}
    </section>
  );
}
