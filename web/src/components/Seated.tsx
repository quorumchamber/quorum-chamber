'use client';

import Link from 'next/link';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DEMO_MODEL } from '@/lib/chain';
import { hasSeat } from '@/lib/claim';
import { getHolders, sitting, type Holders } from '@/lib/floor';
import { OFF, serving } from '@/lib/serving';
import { spectrumRgba } from '@/lib/spectrum';
import { Roll } from './Roll';
import s from './Seated.module.css';

const LAYERS = 16, EXPERTS = 64, SEATS = LAYERS * EXPERTS, HALF = EXPERTS / 2, SHOWN = 12;
const n = (v: number) => v.toLocaleString('en-US');
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
const usd = (micro: string) => { const v = Number(micro); return v === 0 ? '$0' : `$${(v / 1e6).toFixed(v < 10_000 ? 4 : 2)}`; };
const STATE = { here: 'Answering', away: 'Not reachable', short: 'Balance too low' } as const;
/** How long, once it is long enough to say. */
const since = (ms: number) => (ms < 120_000 ? '' : ms < 7_200_000 ? ` for ${Math.floor(ms / 60_000)} min` : ms < 172_800_000 ? ` for ${Math.floor(ms / 3_600_000)} h` : ` for ${Math.floor(ms / 86_400_000)} days`);

/** For each seat, which rows of the list hold it. */
type Taken = number[][];

/** One side of the room: sixteen rows of thirty-two, a row for every layer. */
const Block = memo(function Block({ from, taken, only, mine }: { from: number; taken: Taken; only: number | null; mine: number }) {
  return (
    <div className={s.side}>
      {Array.from({ length: LAYERS * HALF }, (_, i) => {
        const seat = Math.floor(i / HALF) * EXPERTS + from + (i % HALF), by = taken[seat], on = by.length > 0 && (only === null || by.includes(only));
        return <i key={seat} data-seat={seat} className={on ? (by.includes(mine) ? `${s.on} ${s.mine}` : s.on) : by.length ? s.dim : undefined} style={on ? { background: spectrumRgba((seat % EXPERTS) / (EXPERTS - 1)) } : undefined} />;
      })}
    </div>
  );
});

/** Who holds the seats of the live demo's model, drawn as the room's seating plan. Read from the floor, which reads it from Solana. */
export function Seated() {
  const [v, setV] = useState<Holders | null>(null);
  const [state, setState] = useState<'reading' | 'ok' | 'down'>('reading');
  const [row, setRow] = useState<number | null>(null);
  const [seat, setSeat] = useState<number | null>(null);
  const tab = useSyncExternalStore(serving.watch, serving.get, () => OFF);
  const wallet = tab.model === DEMO_MODEL && tab.at !== 'off' ? tab.wallet : '';
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true, near = false;
    const pull = () => {
      if (!near || document.hidden) return;
      getHolders(wallet, AbortSignal.timeout(8000)).then(
        (h) => { if (alive) { setV(h); setState(h ? 'ok' : 'down'); } },
        () => { if (alive) setState((was) => (was === 'ok' ? was : 'down')); });
    };
    // Reading the list makes the floor read the chain, so only somebody who can see it asks.
    const io = new IntersectionObserver(([e]) => { const was = near; near = e.isIntersecting; if (near && !was) pull(); }, { rootMargin: '300px' });
    if (box.current) io.observe(box.current);
    const t = setInterval(pull, 15_000);
    return () => { alive = false; clearInterval(t); io.disconnect(); };
  }, [wallet]);

  const holders = useMemo(() => [...(v?.holders ?? [])].sort((a, b) => Number(sitting(b)) - Number(sitting(a))), [v]);
  const taken = useMemo<Taken>(() => {
    const maps = holders.map((h) => (sitting(h) ? Uint8Array.from(atob(h.map), (c) => c.charCodeAt(0)) : new Uint8Array(SEATS / 8)));
    return Array.from({ length: SEATS }, (_, i) => maps.flatMap((m, r) => (hasSeat(m, i) ? [r] : [])));
  }, [holders]);
  const count = useMemo(() => taken.filter((t) => t.length).length, [taken]);
  const mine = holders.findIndex((h) => h.wallet === wallet);
  const by = seat === null ? [] : taken[seat];
  const point = (e: React.PointerEvent) => { const at = (e.target as HTMLElement).dataset.seat; setSeat(at === undefined ? null : Number(at)); };

  return (
    <section ref={box} className={`panel ${s.box}`} aria-label="Who holds the live chamber’s seats">
      <div className={s.head}>
        <p className={s.count}>{v && !count ? <><b className="num">{n(SEATS)}</b><span>seats, all open right now</span></> : <><b className="num"><Roll value={n(count)} live /></b><span>of 1,024 seats taken</span></>}</p>
        <p className={s.paid}><b className="num"><Roll value={usd(v?.paidMicro ?? '0')} live /></b><span>paid out to holders{v && <>, <a href={`https://solscan.io/account/${v.tab}`} target="_blank" rel="noreferrer">on Solana</a></>}</span></p>
      </div>
      <div className={s.plan} role="img" aria-label={`${n(count)} of 1,024 seats taken`} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setSeat(null)}>
        <Block from={0} taken={taken} only={row} mine={mine} />
        <Block from={HALF} taken={taken} only={row} mine={mine} />
      </div>
      <p className={s.say}>
        {seat !== null
          ? <>Seat {n(seat)}: layer {Math.floor(seat / EXPERTS) + 1}, expert {(seat % EXPERTS) + 1}. <span>{by.length ? `Held by ${by.slice(0, 3).map((r) => (r === mine ? 'you' : short(holders[r].wallet))).join(', ')}${by.length > 3 ? ` and ${by.length - 3} more` : ''}` : 'Free'}</span></>
          : <>Every row is one of the model’s 16 layers, every seat one of its 64 experts. <Link href="/atlas/#live">See which get called most</Link></>}
      </p>
      {holders.length > 0 ? (
        <div className="table-scroll">
          <table className={`table ${s.table}`}>
            <thead><tr><th>Wallet</th><th className="r">Seats</th><th className={`r ${s.wide}`}>Calls answered</th><th className="r">Earned</th><th className={`r ${s.wide}`}>Paid out</th><th>Now</th></tr></thead>
            <tbody>
              {holders.slice(0, SHOWN).map((h, i) => (
                <tr key={h.node} onPointerEnter={() => setRow(i)} onPointerLeave={() => setRow(null)}>
                  <td className="nw mono"><a href={`https://solscan.io/account/${h.wallet}`} target="_blank" rel="noreferrer">{short(h.wallet)}</a>{i === mine && <span className={s.you}>You</span>}</td>
                  <td className="r mono">{n(h.count)}</td>
                  <td className={`r mono ${s.wide}`}>{n(Number(h.calls))}</td>
                  <td className="r mono">{usd(h.signedMicro)}</td>
                  <td className={`r mono ${s.wide}`}>{usd(h.cashedMicro)}</td>
                  <td className={`nw ${h.state === 'here' ? s.here : s.away}`}>{STATE[h.state]}{h.state === 'away' && since(h.quietMs ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {holders.length > SHOWN && <p className={`note ${s.more}`}>And {n(holders.length - SHOWN)} more wallets.</p>}
          {holders.some((h) => h.state === 'away') && <p className={`note ${s.more}`}>Not reachable means the tab or computer with those seats is off. Open this site on it again, or restart the node, and calls start coming by themselves.</p>}
        </div>
      ) : (
        <p className={s.empty}>{state === 'ok' ? 'All of them are free. Claim above, and yours light up here within a minute or so.' : state === 'down' ? 'The list can’t be read right now. Your seats are on Solana either way.' : 'Reading the list.'}</p>
      )}
    </section>
  );
}
