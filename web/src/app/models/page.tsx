import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { OpenModels } from '@/components/OpenModels';
import { Words } from '@/components/Words';
import { READ, ROOMS } from '@/lib/openModels';
import { preview } from '@/lib/preview';
import s from './models.module.css';

const day = new Date(`${READ}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const metadata: Metadata = {
  title: 'Open models | Quorum',
  description: `${ROOMS.length} big open models came out this year, and all ${ROOMS.length} are made of experts. Every one of them drawn to the same scale, a dot for each expert.`,
  ...preview(`${ROOMS.length} big open models this year. All made of experts.`, 'Kimi K3, DeepSeek V4, Qwen3.8, GLM-5.2: every one drawn to the same scale, a dot for each expert.', '/og-models.jpg', `${ROOMS.length} open models drawn side by side, a dot for each expert, with GLM-5.2 in color.`),
};

export default function ModelsPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>{`${ROOMS.length} big open models this year.`}</Words><br /><span className="lit"><Words>{`All ${ROOMS.length} are made of experts.`}</Words></span></h1>
            <p className="lede">Every dot is one expert, a small network inside the model. The bright ones are what a single word wakes, and the rest sleep. That is why one model can sit on many computers. At Quorum, one expert is one seat.</p>
          </header>
          <OpenModels />
          <div className={s.end}>
            <p>These are all the open models on Hugging Face released in 2026 with more than 100 billion parameters and at least 1,000 likes, read on {day}. Layers and experts come from each model&rsquo;s published files. In GLM-5.2, the model Quorum is built for, the bright dots are the 600 seats that wrote its first word here. In the others the number is right and the places are drawn at random. We haven&rsquo;t announced seats in those.</p>
            <div className={s.go}>
              <Link href="/atlas/" className="btn btn-primary">See GLM-5.2’s seats</Link>
              <Link href="/seat/" className="btn btn-ghost">Take a seat</Link>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
