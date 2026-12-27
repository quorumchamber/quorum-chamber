import { TODAY } from '@/lib/today';
import Link from 'next/link';
import { Downloads } from './Downloads';
import { Photo } from './Photo';
import { SeatCalc } from './SeatCalc';
import { SeatsOpen } from './SeatsOpen';
import { Words } from './Words';
import s from './TakeASeat.module.css';

const STEPS = [
  ['Hold the token', '1,000 tokens back one seat. They stay in your wallet.'],
  ['Open the seat page', 'Nothing to install. One browser tab holds up to 64 seats.'],
  ['Sign once', 'Your wallet claims the seats on Solana.'],
  ['Keep the tab open', 'It does the live model’s math a second time, on your processor.'],
  ['Collect cents', 'We pay in USDC for every call that matches, sent once they add up to a cent. That takes 5,000 calls.'],
];

export function TakeASeat() {
  return (
    <section id="seat" className={`section ${s.seat}`}>
      <Photo name="dram" className={s.photo} />
      <div className="wrap over">
        <p className="kicker">Take a seat</p>
        <div className={s.top}>
          <h2 className="display"><Words>Spare memory</Words><br /><span className="lit"><Words>is a seat in the chamber.</Words></span></h2>
          <p className="lede">A seat is about 20 MB of weights held in RAM. Point your machine at the seats you can hold, back them with tokens, and they are owed USDC for the calls they answer: today a cent for every 5,000. {TODAY}</p>
        </div>
        <div className={s.grid}>
          <div className={s.side}>
            <SeatCalc />
            <Downloads />
          </div>
          <div className={`panel ${s.steps}`}>
            <SeatsOpen />
            <h3>Five steps to a seat</h3>
            <ol data-kids="">
              {STEPS.map(([title, body], i) => (
                <li key={title}>
                  <span className={s.idx}>{String(i + 1).padStart(2, '0')}</span>
                  <span><b>{title}</b>{body}</span>
                </li>
              ))}
            </ol>
            <Link href="/seat/#claim" className="btn btn-primary">Take a seat</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
