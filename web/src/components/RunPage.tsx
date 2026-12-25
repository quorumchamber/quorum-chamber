import type { Metadata } from 'next';
import Link from 'next/link';
import { FROM_GB } from '@/lib/athome';
import { WHOLE_GB, type RunModel } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { preview } from '@/lib/preview';
import { Behind } from './Behind';
import { Came } from './Came';
import { CanItRun } from './CanItRun';
import { Footer } from './Footer';
import { Loop } from './Loop';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './RunPage.module.css';

export const runMeta = ({ name, picture }: RunModel): Metadata => ({
  title: `Run ${name} at home: memory, files, command and speed | Quorum`,
  description: `Files with all of ${name} in them start around ${FROM_GB} GB. Pick your computer’s memory and get the one that fits, the command to run it, and the speed others measured.`,
  ...preview(`Can your computer run ${name}?`, `Pick your memory and see how much of this huge open model your computer holds.`, picture, `A grid of 19,200 dots, one for each expert in ${name}, with the part a 16 GB computer could hold in color.`),
});

/** How much of one of the GLM models a visitor's computer holds, then the questions people type into a search box about it. */
export function RunPage({ model, asked }: { model: RunModel; asked: [string, string][] }) {
  const ld = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: asked.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  }).replace(/</g, '\\u003c');
  return (
    <>
      <Came to={model.came} />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Can your computer</Words> <span className="lit"><Words>{`run ${model.name}?`}</Words></span></h1>
            <p className="lede">Anyone can download it for free. Files with all of it start around {FROM_GB} GB, and packed to 4 bits it takes about {Math.round(WHOLE_GB)}. Pick the memory you have and see how much of it fits, then get the command.</p>
          </header>
          <CanItRun model={model}>
            <p className={`note ${s.note}`}>If all of that memory were free, with the model packed to 4 bits. Every dot is one expert. The bright ones are on your computer, and each darker stripe is another one like it. The {GLM.floorGB} GB that every word goes through isn’t drawn, but it is counted.</p>
          </CanItRun>
          {model.name === 'GLM-5.4' && <Loop />}
          <Behind />
          <div className={s.next}>
            <h2 className="display"><Words>So we’re splitting it.</Words></h2>
            <div>
              <p className="lede">Every expert can sit on a different computer. Put one of GLM-5.2’s in this browser and answer for it, or ask the smaller open model that already runs that way.</p>
              <div className={s.go}>
                <Link href="/600/" className="btn btn-primary">Take an expert</Link>
                <Link href="/live/" className="btn btn-ghost">Ask the live model</Link>
              </div>
            </div>
          </div>
          <dl className={s.asked}>
            {asked.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}
          </dl>
        </div>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
      </main>
      <Footer />
    </>
  );
}
