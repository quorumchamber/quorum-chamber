import Link from 'next/link';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import s from './not-found.module.css';
import { Words } from '@/components/Words';

export default function NotFound() {
  return (
    <>
      <Nav solid />
      <main className={s.lost}>
        <Photo name="airglow" className={s.photo} />
        <div className="wrap over">
          <h1 className={`display ${s.h}`} data-r=""><Words>No seat here.</Words><br /><span className="lit"><Words>Only city lights.</Words></span></h1>
          <p className="lede">This page is not in the chamber. <Link className="link" href="/">Back to the floor</Link>.</p>
        </div>
      </main>
    </>
  );
}
