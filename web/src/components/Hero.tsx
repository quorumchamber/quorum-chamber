import Link from 'next/link';
import { R } from '@/lib/rehearsal';
import s from './Hero.module.css';

export function Hero() {
  const runs = R.runs.length;
  const same = R.runs.filter((r) => r.identical).length;
  const liar = R.nodes.find((n) => n.dropped);
  return (
    <section className={s.hero}>
      <picture className={s.photo}>
        <source media="(min-width: 1700px)" srcSet="/img/bench-2688.jpg" />
        <source media="(min-width: 900px)" srcSet="/img/bench-1600.jpg" />
        <img src="/img/bench-960.jpg" alt="A row of open laptops on a walnut desk in front of oxblood parliament seats, every screen lit, tier after tier behind them." />
      </picture>
      <div className={s.shade} aria-hidden="true" />
      <div className={`wrap ${s.copy}`}>
        <h1 className={`display ${s.h1}`}>
          GLM-5.2 doesn&rsquo;t fit on your laptop.
          <span className={s.second}>It fits on all of ours.</span>
        </h1>
        <p className={s.sub}>
          Quorum splits a 744B model into 19,200 seats and spreads them across the machines of the people who hold the token.
          You ask from any laptop. Holders keep the experts in memory and get paid in USDC on Solana every time one is called.
        </p>
        <div className={s.ctas}>
          <Link href="#split" className="btn btn-primary">See one token cross the chamber</Link>
          <Link href="#seat" className="btn btn-ghost">Take a seat</Link>
        </div>
      </div>
      <aside className={s.panel} aria-label="Rehearsal on a local validator">
        <p className={s.panelHead}>Rehearsed on a local validator</p>
        <dl className={s.facts}>
          <div><dt>Matched one machine, bit for bit</dt><dd className="num">{same} of {runs} runs</dd></div>
          <div><dt>A holder that lied on purpose</dt><dd>{liar?.redeemed === '0' ? 'caught, paid $0' : 'caught'}</dd></div>
          <div><dt>The tab, in against out</dt><dd>exact to the unit</dd></div>
        </dl>
        <Link href="#record" className={s.panelLink}>Read the record</Link>
      </aside>
    </section>
  );
}
