import type { Metadata } from 'next';
import { Atlas } from '@/components/Atlas';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import s from './atlas.module.css';
import { Words } from '@/components/Words';
import { preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'Find your seat in GLM-5.2 | Quorum',
  description: 'Pick any of GLM-5.2’s 19,200 seats and see its own face, drawn from the fingerprint of its weights. Check it against Solana, and share it.',
  ...preview('Which seat of GLM-5.2 is yours?', 'One open AI, cut into 19,200 seats, each with its own face. Pick a number, check it against Solana and show it around.', '/og-face.jpg', 'Which seat of GLM-5.2 is yours? Beside it, the fingerprint of seat 7,231 drawn as a half circle of lights.'),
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
            <p className="lede">Each dot is one expert: one ring per layer from the inside out, expert numbers running clockwise from the top. All 19,200 have been packed into seats and checked against the original. Their fingerprints are on Solana, so press a seat and check it. They are open to claim on Solana.</p>
          </div>
          <Atlas />
        </div>
      </main>
      <Footer />
    </>
  );
}
