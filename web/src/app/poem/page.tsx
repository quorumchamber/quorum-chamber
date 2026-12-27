import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Poem } from '@/components/Poem';
import { Warm } from '@/components/Warm';
import { Words } from '@/components/Words';
import run from '@/data/poem.json';
import { preview } from '@/lib/preview';
import s from './poem.module.css';

const n = (v: number) => v.toLocaleString('en-US'), guessed = run.words.slice(1).filter((w) => w.word !== '\n'), right = guessed.filter((w) => w.seats.rank === 1).length, whole = guessed.filter((w) => w.original.rank === 1).length;
const ABOUT = `It got ${right} of the next ${guessed.length} right, with every expert answered by a packed seat.`;

export const metadata: Metadata = {
  title: 'GLM-5.2 reads a poem | Quorum',
  description: `GLM-5.2 read two lines of an 1823 poem and guessed each next word. ${ABOUT}`,
  ...preview('GLM-5.2 reads a poem.', ABOUT, '/og-poem.jpg', 'Two lines of the poem, each word colored if GLM-5.2 saw it coming.'),
};

export default function PoemPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>GLM-5.2 reads a poem.</Words><br /><span className="lit"><Words>{`It saw ${right} of ${guessed.length} coming.`}</Words></span></h1>
            <p className="lede">Two lines from 1823, and after each word the model says what it expects next, knowing only the words before. Every expert it asked was answered by a packed seat. Gray ones surprised it, with its own guess above. Commas count too.</p>
          </header>
          <Poem />
          <p className={s.yours}>It’s a famous poem, so it had help. <Link className="link" href="/predictable/">See what a smaller model makes of your own sentence</Link>.</p>
          <dl className={s.facts}>
            <div><dt>{whole} of {guessed.length}</dt><dd>is what the original got on its full-size weights, reading the same lines beside it</dd></div>
            <div><dt>{n(run.calls)}</dt><dd>calls went to {n(run.distinct)} different seats, out of 19,200</dd></div>
            <div><dt>1 layer</dt><dd>at a time is all the rented server had room for, so two lines took it about two hours. GLM-5.2 <Link className="link" href="/#road">doesn’t answer live yet</Link></dd></div>
          </dl>
          <Warm />
        </div>
      </main>
      <Footer />
    </>
  );
}
