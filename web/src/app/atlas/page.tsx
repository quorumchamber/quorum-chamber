import type { Metadata } from 'next';
import { Atlas } from '@/components/Atlas';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import s from './atlas.module.css';
import { Words } from '@/components/Words';

export const metadata: Metadata = {
  title: 'Atlas | Quorum',
  description: 'Look up any of GLM-5.2’s 19,200 seats: its layer, its expert, the fingerprint of its weights and how closely it matches the original.',
};

export default function AtlasPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <Photo name="dawn" className={s.photo} />
        <div className="wrap over">
          <div className={s.head}>
            <h1 className="display" data-r=""><Words>The atlas.</Words><br /><span className="lit"><Words>Every seat of GLM-5.2.</Words></span></h1>
            <p className="lede">Each dot is one expert: one ring per layer from the inside out, expert numbers running clockwise from the top. All 19,200 have been packed into seats and checked against the original. Once the model is listed on mainnet, the map also shows who holds each one.</p>
          </div>
          <Atlas />
        </div>
      </main>
      <Footer />
    </>
  );
}
