import Link from 'next/link';
import { brand, launched, tradeUrl } from '@/lib/brand';
import { TODAY } from '@/lib/today';
import { CloseScene } from './CloseScene';
import { Contract } from './Contract';
import s from './Close.module.css';
import { Words } from './Words';

export function Close() {
  return (
    <section className={s.close}>
      <div className={s.stage} aria-hidden="true">
        <CloseScene />
      </div>
      <div className={`wrap ${s.in}`}>
        {launched && brand.mint ? (
          <>
            <h2 className={`display ${s.h}`}><Words>The token is live.</Words><br /><span className="lit"><Words>Hold it, take a seat.</Words></span></h2>
            <p className={`lede ${s.lede}`}>Every 1,000 tokens back one seat, and a seat is owed USDC for the calls it answers. {TODAY} Check the address before you buy.</p>
            <div className={s.ca}><Contract /></div>
            <div className={s.ctas}>
              <a href={tradeUrl(brand.mint)} className="btn btn-primary" rel="noopener noreferrer" target="_blank">Trade on Jupiter</a>
              <Link href="/seat/" className="btn btn-ghost">Take a seat</Link>
            </div>
          </>
        ) : (
          <>
            <h2 className={`display ${s.h}`}><Words>The chamber opens</Words><br /><span className="lit"><Words>with the token.</Words></span></h2>
            <p className={`lede ${s.lede}`}>Launching on Meteora. The moment the seat mint is set, every seat needs tokens behind it, the front bench fills by holdings, and holders start paying less to ask.</p>
            <div className={s.ctas}>
              <Link href="/docs/" className="btn btn-primary">Read the mechanism</Link>
              <Link href="/atlas/" className="btn btn-ghost">Open the atlas</Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
