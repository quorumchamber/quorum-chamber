'use client';

import { useCallback, useEffect, useState } from 'react';
import { drawSeats } from '@/lib/picture';
import { getSubjects, leanings } from '@/lib/subjects';
import { Picture } from './Picture';

const n = (v: number) => v.toLocaleString('en-US');

/** A holder's seats in the live demo's model as a picture. The count on it is the one it was opened with, so it doesn't redraw under the button. */
export function SeatPicture({ seats, calls, className }: { seats: number[]; calls: number; className?: string }) {
  const [held] = useState({ model: 'OLMoE 7B', layers: 16, experts: 64, seats, calls }), count = held.seats.length, say = `${n(count)} ${count === 1 ? 'seat' : 'seats'}`;
  const draw = useCallback((c: HTMLCanvasElement, face: string) => drawSeats(c, held, face), [held]);
  const [lean, setLean] = useState('');
  useEffect(() => { let alive = true; getSubjects().then((is) => { if (alive) setLean(leanings(is, held.seats)); }, () => {}); return () => { alive = false; }; }, [held]);
  return (
    <Picture className={className} draw={draw} name={`quorum-${count}-${count === 1 ? 'seat' : 'seats'}.png`} url="https://quorumchamber.com/seat/"
      text={`My computer runs part of an open AI now: ${say} out of ${n(held.layers * held.experts)}.\n\nThere are more free. @quorumchamber`}
      label={`${say} lit on the model’s ${held.layers} rings, one ring a layer.`}
      title="Your part of the model" note="It doesn’t name your wallet. The seats themselves are public on Solana.">
      Every dot is one of its 1,024 experts, and you answer for the lit ones.{lean && ` ${lean}`}
    </Picture>
  );
}
