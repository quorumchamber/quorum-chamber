import Link from 'next/link';
import { Downloads } from './Downloads';
import { Photo } from './Photo';
import { SeatCalc } from './SeatCalc';
import { Words } from './Words';
import { brand } from '@/lib/brand';
import s from './TakeASeat.module.css';

const STEPS = [
  ['Hold the token', '1,000 tokens back one seat. Nothing is locked.'],
  ['Install the node', brand.npmLive ? 'npm install -g quorumchamber, one command-line tool.' : 'One command-line tool, published with the launch.'],
  ['Claim your seats', 'Written on chain as a bitmap, checked against your balance.'],
  ['Serve them', 'Your machine answers the floors that call its seats.'],
  ['Get paid', 'Signed tallies redeem to USDC every 10 minutes.'],
];

export function TakeASeat() {
  return (
    <section id="seat" className={`section ${s.seat}`}>
      <Photo name="dram" className={s.photo} />
      <div className="wrap over">
        <p className="kicker">Take a seat</p>
        <div className={s.top}>
          <h2 className="display"><Words>Spare memory</Words><br /><span className="lit"><Words>is a seat in the chamber.</Words></span></h2>
          <p className="lede">A seat is about 20 MB of weights held in RAM. Point your machine at the seats you can hold, back them with tokens, and every call to them pays your wallet in USDC.</p>
        </div>
        <div className={s.grid}>
          <div className={s.side}>
            <SeatCalc />
            <Downloads />
          </div>
          <div className={`panel ${s.steps}`}>
            <h3>Five steps to a seat</h3>
            <ol data-kids="">
              {STEPS.map(([title, body], i) => (
                <li key={title}>
                  <span className={s.idx}>{String(i + 1).padStart(2, '0')}</span>
                  <span><b>{title}</b>{body}</span>
                </li>
              ))}
            </ol>
            <Link href="/seat/" className="btn btn-primary">Read the seat guide</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
