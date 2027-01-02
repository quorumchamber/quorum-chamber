import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { SideBySide } from '@/components/SideBySide';
import { Words } from '@/components/Words';
import { preview } from '@/lib/preview';
import s from './vs.module.css';

const ABOUT = 'Type one question and two open models answer it at once, OLMoE 7B and GLM-4.7-Flash, each with the board of seats its words call.';

export const metadata: Metadata = {
  title: 'Two open models, side by side | Quorum',
  description: ABOUT,
  ...preview('Two open models, side by side.', ABOUT, '/og-glm.jpg', 'Two open models answering one question side by side, with their boards of seats.'),
};

export default function Page() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>One question.</Words><br /><span className="lit"><Words>Two open models.</Words></span></h1>
            <p className="lede">OLMoE 7B and GLM-4.7-Flash answer at the same moment, and each board lights the seats its words call: 1,024 seats on one side, 2,944 on the other.</p>
          </header>
          <SideBySide />
        </div>
      </main>
      <Footer />
    </>
  );
}
