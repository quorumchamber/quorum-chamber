import Link from 'next/link';
import type { Second } from '@/lib/floor';
import { Roll } from './Roll';
import s from './SecondLook.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const usd = (micro: string) => { const v = Number(micro); return v === 0 ? '$0' : `$${(v / 1e6).toFixed(v < 10_000 ? 4 : 2)}`; };
const PARTS: Record<string, string> = { '0.25': 'A quarter', '0.5': 'Half', '1': 'All' };

/** Who checks the demo's answers a second time, and what they were paid for it. Shown only while the floor really asks them. */
export function SecondLook({ v }: { v: Second }) {
  const part = PARTS[String(v.share)] ?? `${Math.round(v.share * 100)}%`, empty = v.holders === 0;
  return (
    <section className={`panel ${s.second}`} aria-label="Holders look again">
      <div className={s.text}>
        <h2>Holders look again</h2>
        <p>
          {part} of the calculations behind each answer go out a second time, to holders of the same seats, and must come back byte for byte the same. We pay for every one of them in USDC, up to ${Number(v.dailyMicro) / 1e6} a day in all.
        </p>
        <p className={s.go}>
          <Link href="/seat/#claim" className={empty ? 'btn btn-primary' : 'btn btn-ghost'}>{empty ? 'Take the first seats' : 'Take a seat'}</Link>
          <Link href="/seat/#seated" className="btn btn-ghost">See the seating plan</Link>
        </p>
      </div>
      <dl className={s.sums}>
        <div><dt>{v.holders === 1 ? 'Holder' : 'Holders'} seated</dt><dd className="num"><Roll value={n(v.holders)} live /></dd></div>
        <div><dt>Seats with a second look</dt><dd className="num"><Roll value={n(v.seats)} live /><small> of 1,024</small></dd></div>
        <div><dt>Calculated again</dt><dd className="num"><Roll value={n(v.asked)} live /></dd></div>
        <div><dt>Signed to holders</dt><dd className="num"><Roll value={usd(v.paidMicro)} live /></dd></div>
      </dl>
    </section>
  );
}
