import Link from 'next/link';
import s from './Close.module.css';

export function Close() {
  return (
    <section className={s.close}>
      <div className={`wrap ${s.in}`}>
        <h2 className="display">The chamber opens<br /><span className="quiet">with the token.</span></h2>
        <div>
          <p className="lede">Launching on Meteora. The moment the seat mint is set, every seat needs tokens behind it, the front bench fills by holdings, and holders start paying less to ask.</p>
          <div className={s.ctas}>
            <Link href="/docs/" className="btn btn-primary">Read the mechanism</Link>
            <Link href="/atlas/" className="btn btn-ghost">Open the atlas</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
