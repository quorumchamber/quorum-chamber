import Link from 'next/link';
import { Photo } from './Photo';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Holders.module.css';

const FACTS = [
  { big: '19,200', label: 'seats in GLM-5.2', sub: '75 layers × 256 experts' },
  { big: '1,000', label: 'tokens per seat', sub: 'read from your wallet, never locked' },
  { big: '960', label: 'front-bench seats', sub: 'the busiest 5%, for wallets with 0.1% of supply' },
  { big: '35%', label: 'off every answer', sub: 'for holders of 1% (20% at 0.1%)' },
  { big: '0', label: 'fee fields in the program', sub: 'there is no switch to turn one on' },
];

const RATES = [
  { held: 'any amount', rate: 'full price' },
  { held: '0.1% of supply', rate: '20% off' },
  { held: '1% of supply', rate: '35% off' },
];

export function Holders() {
  return (
    <section id="holders" className={`paper section ${s.holders}`}>
      <Photo name="wafer" className={s.photo} />
      <div className="wrap over">
        <p className="kicker">Holders</p>
        <div className={s.top}>
          <h2 className="display"><Words>Hold the token.</Words><br /><span className="lit"><Words>Hold a seat.</Words></span></h2>
          <p className="lede">
            Every seat in the chamber is backed by tokens in its holder&rsquo;s wallet. The program checks that balance when a seat is claimed and again every single time it pays one out. Hold enough and your machine can answer for them. Sell below your seats and those seats go quiet until you buy back.
          </p>
        </div>

        <dl className={s.facts} data-kids="">
          {FACTS.map((f, i) => (
            <div key={f.label} className={s.fact}>
              <dt className={s.factLabel}>{f.label}</dt>
              <dd className={s.factBig}><Roll value={f.big} delay={i * 90} /></dd>
              <dd className={s.factSub}>{f.sub}</dd>
            </div>
          ))}
        </dl>
        <p className="note">Seat unit, front bench and holder rates are set in the program&rsquo;s config account and readable on chain.</p>

        <div className={s.three} data-kids="">
          <article>
            <h3>Claim seats with what you hold</h3>
            <p>A node writes the seats it serves as a bitmap on chain. 1,000 tokens covers one seat; 800,000 cover the 800 seats that fit in 16 GB of free memory. Nothing is staked and nothing can be slashed. The program just reads the wallet.</p>
          </article>
          <article>
            <h3>Sit on the front bench</h3>
            <p>A few experts take far more of the traffic than the rest. The busiest 960 seats are reserved for wallets holding 0.1% of supply, and when several holders share a seat, the floor hands out its calls in proportion to what each one holds.</p>
          </article>
          <article>
            <h3>Pay less to ask</h3>
            <p>The live chamber is free for everybody, and an answer bought on Solana costs a flat cent today. When seats charge per call, holders pay less of it. The seat reads the payer&rsquo;s balance from chain and prices the call itself, so the rate follows the wallet in real time.</p>
            <table className={`table ${s.rates}`} data-rows="">
              <tbody>
                {RATES.map((r) => <tr key={r.held}><td>{r.held}</td><td className="r mono">{r.rate}</td></tr>)}
              </tbody>
            </table>
          </article>
        </div>

        <div className={s.settle}>
          <p><b>Get paid for checking.</b> An answer bought on Solana costs a cent of USDC, and in that same transaction 90% of it goes to the holders whose seats re-checked that answer, split by how many calls each one checked.</p>
          <Link href="/settle/" className="btn btn-ghost">Buy one for a cent</Link>
        </div>
      </div>
    </section>
  );
}
