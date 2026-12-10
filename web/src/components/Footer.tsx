import Link from 'next/link';
import { Mark } from './Mark';
import { brand } from '@/lib/brand';
import s from './Footer.module.css';

export function Footer() {
  return (
    <footer className={s.foot}>
      <div className={`wrap ${s.in}`}>
        <div className={s.brand}>
          <Link href="/" className="wordmark"><Mark />{brand.name}</Link>
          <p className={s.line}>One open model, seated across the machines of the people who hold it. Settled in USDC on Solana. The token launches on Meteora.</p>
        </div>
        <div className={s.cols}>
          <div>
            <h3 className={s.h}>Read</h3>
            <Link href="/docs/">Mechanism</Link>
            <Link href="/seat/">Take a seat</Link>
            <Link href="/atlas/">Atlas</Link>
            <Link href="/#record">Rehearsal record</Link>
          </div>
          <div>
            <h3 className={s.h}>Program</h3>
            <a href={brand.explorer} className="mono" rel="noopener noreferrer" target="_blank">{brand.programId.slice(0, 4)}…{brand.programId.slice(-4)}</a>
            <span>Anchor 1.2, SBPF v2</span>
            <span>On Solana mainnet</span>
            {brand.npmLive && <a href={brand.npmUrl} rel="noopener noreferrer" target="_blank">npm · {brand.npm}</a>}
          </div>
          <div>
            <h3 className={s.h}>Built on</h3>
            <a href="https://github.com/JustVugg/colibri" rel="noreferrer">Colibri (Apache-2.0)</a>
            <span>GLM-5.2 open weights</span>
            <span>Solana</span>
            <span>Earth: NASA Blue Marble, Black Marble</span>
            <span>Orbital photos: NASA, ISS crews</span>
            <span>Silicon: Rob Bulmahn (CC BY 2.0), Fritzchens Fritz (CC0)</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
