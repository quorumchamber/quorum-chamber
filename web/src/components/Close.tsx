import Link from 'next/link';
import { CloseScene } from './CloseScene';
import s from './Close.module.css';

export function Close() {
  return (
    <section className={s.close}>
      <div className={s.stage} aria-hidden="true">
        <CloseScene />
      </div>
      <div className={`wrap ${s.in}`}>
        <h2 className={`display ${s.h}`}>The chamber opens<br /><span className="quiet">with the token.</span></h2>
        <p className={`lede ${s.lede}`}>Launching on Meteora. The moment the seat mint is set, every seat needs tokens behind it, the front bench fills by holdings, and holders start paying less to ask.</p>
        <div className={s.ctas}>
          <Link href="/docs/" className="btn btn-primary">Read the mechanism</Link>
          <Link href="/atlas/" className="btn btn-ghost">Open the atlas</Link>
        </div>
      </div>
    </section>
  );
}
