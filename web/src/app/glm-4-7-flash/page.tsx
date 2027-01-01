import type { Metadata } from 'next';
import { AskFlash } from '@/components/AskFlash';
import { FlashCode } from '@/components/FlashCode';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Words } from '@/components/Words';
import { preview } from '@/lib/preview';
import s from '@/app/glm-4-7-flash/glm.module.css';

const ABOUT = 'An open GLM model, cut into 2,944 seats, answering live. Ask it, and watch which seats each word calls.';

export const metadata: Metadata = {
  title: 'Ask GLM-4.7-Flash | Quorum',
  description: ABOUT,
  ...preview('Ask GLM-4.7-Flash.', ABOUT, '/og-glm.jpg', 'Ask GLM-4.7-Flash. Watch its seats. The board of its 2,944 seats after a real answer, the ones its words called lit.'),
};

export default function Page() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Ask GLM-4.7-Flash.</Words><br /><span className="lit"><Words>Watch its seats work.</Words></span></h1>
            <p className="lede">An open GLM model of about 30 billion parameters, cut into 2,944 seats of 5 MB. Each word asks 4 experts in each of its 46 layers, and the board lights up the seats that answered.</p>
          </header>
          <AskFlash />
          <FlashCode />
        </div>
      </main>
      <Footer />
    </>
  );
}
