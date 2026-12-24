import Link from 'next/link';
import type { Reading, Second } from '@/lib/floor';
import { Roll } from './Roll';
import s from './SecondLook.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const usd = (micro: string) => { const v = Number(micro); return v === 0 ? '$0' : `$${(v / 1e6).toFixed(v < 10_000 ? 4 : 2)}`; };
const PARTS: Record<string, string> = { '0.25': 'a quarter of its calls go', '0.5': 'half of its calls go', '1': 'every call to it goes' };

/** Who checks the demo's answers a second time, and what they were paid for it. Shown only while the floor really asks them. */
export function SecondLook({ v, reading }: { v: Second; reading?: Reading | null }) {
  const part = PARTS[String(v.share)] ?? `${Math.round(v.share * 100)}% of its calls go`, empty = v.holders === 0;
  return (
    <section className={`panel ${s.second}`} aria-label="Holders look again">
      <div className={s.text}>
        <h2>Holders look again</h2>
        <p>
          Take a seat, keep it on, and {part} to you as well as to our machine. The two results must match byte for byte. We pay for each one in USDC, up to ${Number(v.dailyMicro) / 1e6} a day for all holders together.
        </p>
        {reading && (
          <figure className={s.book}>
            <figcaption>{reading.on ? 'Reading now' : 'When nobody asks, it reads'}: <cite>{reading.title}</cite>{reading.at > 0 && <span className="num">{Math.max(1, Math.round(reading.at * 100))}% through</span>}</figcaption>
            {reading.on && reading.line ? <blockquote>{reading.line}</blockquote> : <p>The book opens when a holder’s seat is on, so there is something to check even when nobody has a question.</p>}
          </figure>
        )}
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
