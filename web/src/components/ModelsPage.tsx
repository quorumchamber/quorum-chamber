import Link from 'next/link';
import { READ } from '@/lib/openModels';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { OpenModels } from './OpenModels';
import s from './ModelsPage.module.css';

const day = new Date(`${READ}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function ModelsPage({ start }: { start?: number }) {
  return (
    <>
      <Came to="models" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <OpenModels start={start} />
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
