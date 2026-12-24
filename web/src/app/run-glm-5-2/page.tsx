import type { Metadata } from 'next';
import Link from 'next/link';
import { CanItRun } from '@/components/CanItRun';
import { Came } from '@/components/Came';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Words } from '@/components/Words';
import { PUBLISHED_TB, WHOLE_GB, WORD_GB } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { preview } from '@/lib/preview';
import s from './run.module.css';

const whole = Math.round(WHOLE_GB), seats = GLM.seats.toLocaleString('en-US');

export const metadata: Metadata = {
  title: 'Can your computer run GLM-5.2? Memory needed, and how much fits | Quorum',
  description: `GLM-5.2 needs about ${whole} GB of memory packed to 4 bits. Pick your computer’s memory and see how much of the model it holds, and how many computers like yours hold all of it.`,
  ...preview('Can your computer run GLM-5.2?', 'Pick your memory and see how much of a 744B open model your computer holds.', '/og-run.jpg', 'A grid of 19,200 dots, one for each expert in GLM-5.2, with the part a 16 GB computer could hold in color.'),
};

const ASKED: [string, string][] = [
  ['How much memory does GLM-5.2 need?', `About ${whole} GB packed to 4 bits the way we pack it: ${seats} experts of about ${GLM.expertMB} MB each, and ${GLM.floorGB} GB that every word goes through. The files its authors published come to ${PUBLISHED_TB} TB. Other ways of packing it come out bigger or smaller.`],
  ['Can I run GLM-5.2 on a laptop?', 'Not all of it at once, unless your laptop has more memory than any we know of. Some programs leave most of the model on the disk and fetch experts as a word needs them. That gets by with less memory and is a lot slower.'],
  ['Why can it be split at all?', `Because it is made of experts, small networks that sit side by side in ${GLM.sparse} of its layers. One word calls ${GLM.sparse * GLM.topK} of the ${seats}, about ${WORD_GB.toFixed(0)} GB worth. The others do nothing for that word, so they don’t have to be on the same computer.`],
  ['What does Quorum do with that?', 'It makes every expert a seat that somebody’s computer can hold. Holders of the token keep a few seats each, answer when a word calls them, and are paid for the calls in USDC on Solana.'],
  ['Is GLM-5.2 running on Quorum today?', 'Not yet, and its seats aren’t open. What you can ask today is OLMoE 7B, a smaller open model built the same way, split across six of our machines. Its seats are open, and a browser tab is enough to hold them.'],
];

const LD = JSON.stringify({
  '@context': 'https://schema.org', '@type': 'FAQPage',
  mainEntity: ASKED.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
}).replace(/</g, '\\u003c');

export default function RunPage() {
  return (
    <>
      <Came to="run" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Can your computer</Words> <span className="lit"><Words>run GLM-5.2?</Words></span></h1>
            <p className="lede">Anyone can download it for free. Running it takes about {whole} GB of memory. Pick what you have and see how far that goes.</p>
          </header>
          <CanItRun />
          <p className={`note ${s.note}`}>If all of that memory were free, with the model packed to 4 bits. Every dot is one expert. The bright ones are on your computer, and each darker stripe is another one like it. The {GLM.floorGB} GB that every word goes through isn’t drawn, but it is counted.</p>
          <div className={s.next}>
            <h2 className="display"><Words>So we’re splitting it.</Words></h2>
            <div>
              <p className="lede">A smaller open model already runs that way here. Ask it something, or hold a piece of it in a browser tab.</p>
              <div className={s.go}>
                <Link href="/live/" className="btn btn-primary">Ask the live model</Link>
                <Link href="/seat/" className="btn btn-ghost">Take a seat</Link>
              </div>
            </div>
          </div>
          <dl className={s.asked}>
            {ASKED.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}
          </dl>
        </div>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: LD }} />
      </main>
      <Footer />
    </>
  );
}
