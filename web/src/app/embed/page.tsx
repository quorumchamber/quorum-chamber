import type { Metadata } from 'next';
import { EmbedDemo } from '@/components/EmbedDemo';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Words } from '@/components/Words';
import { preview } from '@/lib/preview';
import s from './embed.module.css';

const ABOUT = 'Two lines put an ask box on any web page. GLM-4.7-Flash answers in it, and a board lights the seats each word calls. No key, no sign-up, no cookies.';

export const metadata: Metadata = {
  title: 'Put GLM on your page | Quorum',
  description: ABOUT,
  ...preview('Put GLM on your page.', ABOUT, '/og-glm.jpg', 'An ask box on a plain web page, answered by GLM-4.7-Flash with its board of seats.'),
};

export default function Page() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Two lines.</Words><br /><span className="lit"><Words>GLM on your page.</Words></span></h1>
            <p className="lede">Paste them into any site and its readers can ask GLM-4.7-Flash, an open model of 2,944 seats, and watch the seats light as it answers. No key, no sign-up, no cookies.</p>
          </header>
          <EmbedDemo />
          <p className={s.note}>Both boxes here are live. The answers come from servers of ours for now, and seats people claim don&apos;t answer there yet. GLM-5.2, with 19,200 seats open to claim on Solana, is the model this is built for.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
