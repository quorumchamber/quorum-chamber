'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { b58encode } from '@/lib/b58';
import { brand, tradeUrl } from '@/lib/brand';
import { walletKey } from '@/lib/chain';
import { ENOUGH, landed, most, pick, places, prepare, standing, type Places, type Standing } from '@/lib/claim';
import { seatXY, type Geometry } from '@/lib/hemi';
import { spectrumRgba } from '@/lib/spectrum';
import { connect, signAndSend, watchWallets, type Connected, type Wallet } from '@/lib/wallets';
import { Words } from './Words';
import s from './ClaimSeats.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const sol = (lamports: number) => (lamports < 100_000 ? 'under 0.0001 SOL' : `${(lamports / 1e9).toFixed(4)} SOL`);
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
const START = 8;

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

const declined = (e: unknown) => /reject|declin|denied|cancel/i.test((e as Error)?.message ?? '') || (e as { code?: number })?.code === 4001;

function Map({ st, mine }: { st: Standing | null; mine: number[] }) {
  const perRing = st?.perRing ?? 16, rings = (st?.total ?? 80) / perRing, lit = new Set(mine);
  const g: Geometry = { cx: 300, cy: 292, r0: 136, r1: 284, rings, perRing };
  return (
    <svg viewBox="0 0 600 306" role="img" aria-label={mine.length ? `${mine.length} of ${st?.total} seats chosen: ${ranges(mine)}` : `${rings * perRing} seats, none chosen`}>
      {Array.from({ length: rings * perRing }, (_, i) => {
        const [x, y] = seatXY(g, Math.floor(i / perRing), i % perRing), on = lit.has(i);
        return <circle key={i} cx={x.toFixed(2)} cy={y.toFixed(2)} r={on ? 7.5 : 5} style={{ fill: on ? spectrumRgba((i % perRing) / (perRing - 1)) : 'rgba(206, 224, 255, 0.17)' }} />;
      })}
    </svg>
  );
}

export function ClaimSeats({ mint, ticker }: { mint: string; ticker: string }) {
  const [open, setOpen] = useState(brand.joinLive);
  const [machine, setMachine] = useState('');
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [who, setWho] = useState<Connected | null>(null);
  const [st, setSt] = useState<Standing | null>(null);
  const [count, setCount] = useState(START);
  const [ready, setReady] = useState<{ cost: number; fee: bigint } | null>(null);
  const [why, setWhy] = useState('');
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const [here, setHere] = useState('');
  const at = useRef<Places | null>(null);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get('node') ?? '';
    setHere(window.location.href);
    if (given) { setMachine(given); setOpen(true); }
    return watchWallets(setWallets);
  }, []);
  // The section is drawn after the page, so the browser's own jump to #claim finds nothing.
  useEffect(() => { if (open && window.location.hash === '#claim') box.current?.scrollIntoView(); }, [open]);

  const key = useMemo(() => walletKey(machine), [machine]);
  const nodeKey = key ? machine.trim() : '';
  const can = st ? most(st) : 0;
  const seats = useMemo(() => (st && who && can > 0 ? pick(st, who.account.publicKey, Math.min(count, can)) : []), [st, who, can, count]);
  const same = !!st?.node && b58encode(st.node.nodeKey) === nodeKey && ranges(st.node.seats) === ranges(seats);

  const read = useCallback(async (c: Connected, k: Uint8Array) => {
    setWhy('');
    try {
      at.current = await places(c.account.publicKey, mint);
      const now = await standing(c.account.publicKey, k, at.current);
      setSt(now);
      setCount((v) => Math.max(1, Math.min(now.node?.seats.length || v, most(now))));
    } catch {
      setWhy('Solana did not answer just now. Try again in a moment.');
    }
  }, [mint]);

  useEffect(() => { if (who && key) void read(who, key); else setSt(null); }, [who, key, read]);

  // What the signature would cost, tried on the chain without sending it.
  useEffect(() => {
    setReady(null);
    if (!st || !who || !key || !seats.length || same || phase.at !== 'idle') return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      prepare(at.current!, { wallet: who.account.publicKey, nodeKey: key, seats, total: st.total, now: st.node, fee: st.fee }, st.lamports, ctl.signal).then(
        (r) => { setReady({ cost: r.cost, fee: r.fee }); setWhy(''); },
        (e) => { if (!ctl.signal.aborted) setWhy((e as Error).message); });
    }, 350);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [st, who, key, seats, same, phase.at]);

  const pickWallet = async (w: Wallet) => {
    setWhy('');
    try {
      setWho(await connect(w));
    } catch (e) {
      setWhy(declined(e) ? `${w.name} was not connected. Nothing was signed.` : `${w.name} did not connect. Unlock it and try again.`);
    }
  };

  const claim = async () => {
    if (!st || !who || !key) return;
    const want = seats;
    setWhy('');
    setPhase({ at: 'sign' });
    try {
      const { tx } = await prepare(at.current!, { wallet: who.account.publicKey, nodeKey: key, seats: want, total: st.total, now: st.node, fee: st.fee }, st.lamports);
      const sent = await signAndSend(who, tx);
      setPhase({ at: 'wait' });
      setPhase({ at: 'done', sig: await landed(sent), seats: want });
    } catch (e) {
      setPhase({ at: 'idle' });
      setWhy(declined(e) ? 'You declined it, so nothing was sent.' : (e as Error).message);
    }
  };

  if (!open) return null;
  const busy = phase.at === 'sign' || phase.at === 'wait', done = phase.at === 'done' ? phase : null;
  const inPhantom = `https://phantom.app/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(brand.site)}`;

  return (
    <section id="claim" ref={box} className={`wrap ${s.block}`}>
      <div className={s.intro}>
        <p className="kicker">Claim from your wallet</p>
        <h2 className="display"><Words>One command,</Words> <span className="lit"><Words>one signature.</Words></span></h2>
        <p className="lede">Run <code>quorum join</code> on the machine that will stay on. It prints a link to this panel. Your wallet claims the seats here, and the machine starts serving them by itself.</p>
      </div>
      <div className={`panel ${s.box}`}>
        <div className={s.left}>
          <div className={s.part}>
            <label htmlFor="claim-node">Your machine’s key</label>
            <input id="claim-node" value={machine} onChange={(e) => { setMachine(e.target.value); setPhase({ at: 'idle' }); }} placeholder="The address quorum join prints" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} aria-describedby="claim-node-note" />
            <p id="claim-node-note" className="note">{machine && !key ? 'That is not a key. It is 32 to 44 letters and digits.' : key ? <>Your terminal should show <span className={s.key}>{short(nodeKey)}</span> too. Claim only for a machine you run.</> : 'The link it prints fills this in. Claim only for a machine you run.'}</p>
          </div>

          <div className={s.part}>
            <p className={s.label}>Wallet that holds {ticker}</p>
            {who ? (
              <p className={s.who}>
                <img src={who.wallet.icon} alt="" width={22} height={22} />
                <span className="mono">{short(who.account.address)}</span>
                <span className={s.held}>{st ? `${n(st.held)} ${ticker}` : 'Reading'}</span>
                <button type="button" onClick={() => { setWho(null); setPhase({ at: 'idle' }); }} disabled={busy}>Change</button>
              </p>
            ) : wallets.length ? (
              <div className={s.wallets}>
                {wallets.map((w) => (
                  <button key={w.name} type="button" className="btn btn-ghost" onClick={() => void pickWallet(w)} disabled={!key}>
                    <img src={w.icon} alt="" width={20} height={20} />{w.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className={s.none}>No Solana wallet in this browser. Open this page where yours is, or <a href={inPhantom}>open it in Phantom</a> on your phone.</p>
            )}
          </div>

          <div className={s.part}>
            <label htmlFor="claim-count">Seats</label>
            <div className={s.slider}>
              <input id="claim-count" type="range" min={1} max={Math.max(2, can)} value={Math.min(count, Math.max(1, can))} onChange={(e) => { setCount(Number(e.target.value)); setPhase({ at: 'idle' }); }} disabled={can < 2 || busy} />
              <output className="num">{seats.length || '0'}</output>
            </div>
            <p className="note">
              {!st ? 'One seat for every 1,000 held. The tokens stay in your wallet.'
                : can === 0 ? <>One seat needs {n(st.perSeat)} {ticker}, and this wallet holds {n(st.held)}. <a href={tradeUrl(mint)}>Get {ticker}</a></>
                  : `Seats ${ranges(seats)} of ${st.name}, backed by ${n(seats.length * st.perSeat)} ${ticker} that stay in your wallet.`}
            </p>
          </div>

          <div className={s.end} aria-live="polite">
            {done ? (
              <p className={s.done}>
                <b>{done.seats.length === 1 ? 'The seat is yours.' : `${n(done.seats.length)} seats are yours.`}</b>
                Your terminal starts serving them in about ten seconds. <a href={`https://explorer.solana.com/tx/${done.sig}`}>See the claim on Solana</a>
              </p>
            ) : (
              <>
                <button type="button" className="btn btn-primary" onClick={() => void claim()} disabled={busy || !ready || same}>
                  {phase.at === 'sign' ? 'Sign in your wallet' : phase.at === 'wait' ? 'Waiting for Solana' : same ? 'Already yours' : seats.length ? `Claim ${n(seats.length)} ${seats.length === 1 ? 'seat' : 'seats'}` : 'Claim seats'}
                </button>
                <p className={`note ${why ? s.bad : ''}`} role={why ? 'alert' : undefined}>
                  {why || (ready && st
                    ? `Costs ${sol(ready.cost)} once${ready.fee > 0n ? `, ${+(Number(ready.fee) / 1e9).toFixed(4)} of it left with your machine’s key to pay for payouts` : ''}.${st.fee > 0n && ready.fee < ENOUGH ? ' Send that key about 0.005 SOL before its first payout.' : ''}`
                    : 'You sign once. Nothing is staked, locked or approved for later.')}
                </p>
              </>
            )}
          </div>
        </div>
        <figure className={s.fig}>
          <Map st={st} mine={done ? done.seats : seats} />
          <figcaption>
            <b className="num">{seats.length}</b>
            <span>of {st?.total ?? 80} seats</span>
          </figcaption>
        </figure>
      </div>
      {st?.node && st.node.seats.length > 0 && !done && !same && (
        <p className={`note ${s.after}`}>This wallet already holds seats {ranges(st.node.seats)} on {b58encode(st.node.nodeKey) === nodeKey ? 'this machine' : `the machine ${short(b58encode(st.node.nodeKey))}`}. Claiming replaces them with the ones above.</p>
      )}
    </section>
  );
}
