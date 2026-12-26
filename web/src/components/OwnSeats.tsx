'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { covered, hues, MOST_OWN, offer, wordAt } from '@/lib/own';
import type { MoeSeats } from '@/lib/moe';
import { work } from '@/lib/sit';
import { nearSeat } from '@/lib/nearSeat';
import { step } from '@/lib/step';
import type { Token } from '@/lib/wordtrace';
import s from './OwnSeats.module.css';

/** What this tab worked out for a token: the first seat that did, how many calls, and how many came out like our machines'. */
export type Did = { seat: number; calls: number; same: number };
export type OwnToken = Token & { own?: Did };
/** The color of the words of the first, second, third and fourth seat somebody takes. */
export const OWN_HUES = ['#4d8dff', '#d98a16', '#a36bff', '#1fae9c'];
export const hueIn = (seats: readonly number[], seat: number) => OWN_HUES[Math.max(0, seats.indexOf(seat)) % OWN_HUES.length];
const n = (v: number) => v.toLocaleString('en-US');

/** The seats this tab holds while the page is open, and the math it does with them. */
export function useOwnSeats() {
  const held = useRef(new Map<number, MoeSeats>());
  const [seats, setSeats] = useState<number[]>([]);
  const [coming, setComing] = useState<{ seat: number; part: number } | null>(null);
  const [trouble, setTrouble] = useState('');
  /** Reads a seat and gives all of them, or null when it didn't come. `sat` is called once the answer is on its way. */
  const take = async (seat: number): Promise<number[] | null> => {
    setTrouble(''); setComing({ seat, part: 0 });
    try {
      const { bring } = await import('@/lib/bring');
      held.current.set(seat, await bring(seat, (x) => setComing({ seat, part: x.done / x.of })));
      const all = [...held.current.keys()];
      setSeats(all);
      return all;
    } catch {
      setTrouble('The seat didn’t arrive. Its file comes from Hugging Face, so check the connection and try once more.');
      setComing(null);
      return null;
    }
  };
  const sat = () => setComing(null);
  /** Works out a token's calls. Null when none of them is for a seat held here. */
  const answer = async (calls: readonly [number, string, string][]): Promise<Did | null> => {
    let did: Did | null = null;
    for (const [seat, x, right] of calls) {
      const m = held.current.get(seat), got = m && (await work(m, seat, [0, 0, x]).catch(() => null));
      if (!m) continue;
      did ??= { seat, calls: 0, same: 0 };
      did.calls++;
      if (got?.[1] === right) did.same++;
    }
    if (did && did.same === did.calls) step('owned');
    return did;
  };
  return { seats, coming, trouble, take, sat, answer };
}

/** What the tab did for an answer, word by word: the seat that colors each token, and the sums. */
export function doneBy(toks: readonly OwnToken[]) {
  const texts = toks.map((t) => t.text), by = hues(texts, toks.map((t) => (t.own && t.own.same === t.own.calls ? t.own.seat : null))), at = wordAt(texts);
  const sum = (f: (d: Did) => number) => toks.reduce((a, t) => a + (t.own ? f(t.own) : 0), 0);
  return { by, words: Math.max(-1, ...at) + 1, mine: new Set(at.filter((w, i) => w >= 0 && by[i] !== null)).size, calls: sum((d) => d.calls), same: sum((d) => d.same) };
}

/** The words of an answer for a picture, each with the color of the seat here that worked on it. */
export function colored(toks: readonly OwnToken[], by: readonly (number | null)[], seats: readonly number[]): { text: string; color: string | null }[] {
  const at = wordAt(toks.map((t) => t.text)), out: { text: string; color: string | null }[] = [];
  let gap = true;
  toks.forEach((t, i) => {
    for (const [part] of t.text.matchAll(/\s+|\S+/g)) {
      if (!/\S/.test(part)) { gap = true; continue; }
      if (gap || !out.length) out.push({ text: '', color: null });
      gap = false;
      const w = out.at(-1)!;
      w.text += part;
      if (at[i] === out.length - 1 && by[i] !== null) w.color = hueIn(seats, by[i]!);
    }
  });
  return out;
}

type Props = {
  toks: readonly OwnToken[]; own: ReturnType<typeof useOwnSeats>;
  /** The answer is being written once more. */ again: boolean; /** Why that stopped. */ stopped: string;
  /** The seats this answer was asked with. */ asked: readonly number[];
  busy: boolean; onTake: (seat: number) => void;
};
/** Under an answer: put one of the seats it called into this tab, and watch the same answer being worked on here. */
export function OwnSeats({ toks, own, again, stopped, asked, busy, onTake }: Props) {
  const { seats, coming, trouble } = own, did = doneBy(toks), some = did.mine > 0 && asked.length > 0;
  const next = seats.length < MOST_OWN ? offer(toks, seats) : null, now = next && seats.length ? next.mine - covered(toks, seats).mine : 0;
  if (did.words < 5 || (!some && !next)) return null;
  const said = trouble || stopped, all = toks.reduce((a, t) => a + t.e.reduce((b, l) => b + l.length, 0), 0);
  return (
    <section className={s.box} aria-label="Work on this answer in your browser">
      <h3>{some ? did.mine === did.words ? `Your browser worked on all ${did.words} words` : `Your browser worked on ${did.mine} of these ${did.words} words` : 'Your browser can work on this answer too'}</h3>
      <p>
        {again ? 'The same answer is being written again. A word gets its color when your browser has done its part of it.'
          : some ? <>{did.same === did.calls ? `Of the ${n(all)} calls in this answer it did ${n(did.calls)}, and matched our machines to the byte every time.` : `${n(did.same)} of its ${n(did.calls)} calls matched our machines.`} {seats.length === 1 ? 'The seat stays' : 'The seats stay'} in this tab for your next questions.</>
          : <>Seat {n(next!.seat)} is one of the model’s 1,024 experts, and it was called for {next!.mine} of these {next!.words} words. Put it in this tab, and we write the same answer again while your browser does the same math and compares.</>}
      </p>
      {seats.length > 0 && <ul className={s.seats}>{seats.map((x) => <li key={x}><i style={{ background: hueIn(seats, x) }} />Seat {n(x)}</li>)}</ul>}
      <div className={s.acts}>
        {next && <button type="button" className={`btn ${some ? 'btn-ghost' : 'btn-primary'}`} disabled={busy || !!coming} {...nearSeat} onClick={() => onTake(next.seat)}>
          {coming ? `Reading seat ${n(coming.seat)}, ${Math.round(coming.part * 100)}%` : some ? `Add seat ${n(next.seat)} for ${now} more ${now === 1 ? 'word' : 'words'}` : `Put seat ${n(next.seat)} in this tab`}
        </button>}
        {some && !again ? <span className={s.links}><a href="#picture">See it as a picture</a><Link href={`/seat/?seat=${seats[0]}#claim`}>Keep seat {n(seats[0])}</Link></span> : !some && <span>13 MB, no wallet, nothing to install</span>}
      </div>
      {said && <p className={s.trouble} role="status">{said}</p>}
    </section>
  );
}
