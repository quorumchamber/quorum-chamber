import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Words } from '@/components/Words';
import { preview } from '@/lib/preview';
import { SHIPPED, hour } from '@/lib/shipped';
import s from './shipped.module.css';

const HOURS = 48;
const first = SHIPPED.filter((x) => hour(x.at) < HOURS);

export const metadata: Metadata = {
  title: 'The first 48 hours | Quorum',
  description: `${first.length} things came out in the 48 hours after launch, and every one of them can be opened and tried.`,
  ...preview('48 hours after launch.', `${first.length} things came out, and every one of them can be opened and tried.`, '/og-shipped.jpg', `The first 48 hours: ${first.length} things you can open, on a strip with a cell for each hour.`),
};

export default function ShippedPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>The first 48 hours.</Words><br /><span className="lit"><Words>{`${first.length} things you can open.`}</Words></span></h1>
            <p className="lede">From the minute the token went live. No plans on this list, only what is already out. Each line goes to the thing itself.</p>
          </header>
          <div className={s.board}>
            <div className={s.strip} role="img" aria-label={`${HOURS} cells, one for each hour after launch, lit where something came out.`}>
              {Array.from({ length: HOURS }, (_, h) => {
                const n = first.filter((x) => hour(x.at) === h).length;
                return <i key={h} className={n ? s.on : ''} style={{ ['--t' as string]: h / (HOURS - 1), ['--n' as string]: n }} />;
              })}
              <span>Launch</span><span>24 hours</span><span>48</span>
            </div>
            <ol className={s.list}>
              {first.map((x) => {
                const body = <><time dateTime={x.at}>+{hour(x.at)}h</time><span><b>{x.title}</b><small>{x.proof}</small></span></>;
                return (
                  <li key={x.title}>
                    {x.href.startsWith('/') ? <Link href={x.href}>{body}</Link> : <a href={x.href} target="_blank" rel="noopener noreferrer">{body}</a>}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
