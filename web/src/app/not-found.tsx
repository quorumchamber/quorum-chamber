import Link from 'next/link';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import { CALLED, meant, PAGES } from '@/lib/pages';
import s from './not-found.module.css';
import { Words } from '@/components/Words';

// Our posts carry no links, so people type the address they saw in a picture. Before anything is drawn, a near miss goes on to the page it meant.
const GO = `(function(){var l=location,to=(${meant.toString()})(l.pathname,${JSON.stringify(PAGES)},${JSON.stringify(CALLED)});if(to&&to!==l.pathname){try{sessionStorage.setItem('meant','1')}catch(e){}l.replace(to+l.search+l.hash)}})()`;

export default function NotFound() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: GO }} />
      <Nav solid />
      <main className={s.lost}>
        <Photo name="airglow" className={s.photo} />
        <div className="wrap over">
          <h1 className={`display ${s.h}`} data-r=""><Words>No seat here.</Words><br /><span className="lit"><Words>Only city lights.</Words></span></h1>
          <p className="lede">There is no page at this address. <Link className="link" href="/live/">Ask the live model</Link>, <Link className="link" href="/sit/">take a seat</Link>, or go <Link className="link" href="/">back to the floor</Link>.</p>
        </div>
      </main>
    </>
  );
}
