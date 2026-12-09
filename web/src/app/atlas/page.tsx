import type { Metadata } from 'next';
import { Atlas } from '@/components/Atlas';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import s from './atlas.module.css';
import { Words } from '@/components/Words';

export const metadata: Metadata = {
  title: 'Atlas | Quorum',
  description: 'Every seat of GLM-5.2, its layer and expert, and who holds it. Plus the 80-seat rehearsal chamber with its real holders.',
};

export default function AtlasPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <Photo name="dawn" className={s.photo} />
        <div className="wrap over">
          <div className={s.head}>
            <h1 className="display" data-r=""><Words>The atlas.</Words><br /><span className="lit"><Words>Every seat, every holder.</Words></span></h1>
            <p className="lede">Each dot is one expert: one ring per layer from the inside out, expert numbers running clockwise from the top. Once the model is listed, this map reads the seat bitmaps straight from the program, so anyone can see who holds what.</p>
          </div>
          <Atlas />
        </div>
      </main>
      <Footer />
    </>
  );
}
