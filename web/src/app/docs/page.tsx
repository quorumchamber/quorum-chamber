import type { Metadata } from 'next';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { render } from '@/lib/md';
import s from './docs.module.css';

export const metadata: Metadata = {
  title: 'How Quorum works',
  description: 'The mechanism: seats, the floor, tabs and tallies, the front bench, keeping seats honest, and the Solana program.',
};

export default function Docs() {
  const md = readFileSync(join(process.cwd(), 'src/data/mechanism.md'), 'utf8');
  const { nodes, headings } = render(md);
  return (
    <>
      <Nav solid />
      <main className={`paper ${s.docs}`}>
        <div className={`wrap ${s.grid}`}>
          <aside className={s.toc} aria-label="Contents">
            <p className={s.tocHead}>Contents</p>
            <ol>
              {headings.filter((h) => h.level === 2).map((h) => <li key={h.id}><a href={`#${h.id}`}>{h.text.replace(/^\d+\.\s*/, '')}</a></li>)}
            </ol>
          </aside>
          <article className={s.prose}>{nodes}</article>
        </div>
      </main>
      <Footer />
    </>
  );
}
