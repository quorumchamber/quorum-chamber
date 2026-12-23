import type { Metadata } from 'next';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import { render } from '@/lib/md';
import { figures } from '@/components/figs/Figures';
import { Roll } from '@/components/Roll';
import s from './docs.module.css';
import { Toc } from './Toc';
import { Words } from '@/components/Words';
import { HOME_CARD, preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'How Quorum works',
  description: 'The mechanism: seats, the floor, tabs and tallies, the front bench, keeping seats honest, and the Solana program.',
  ...preview('How Quorum works', 'Seats, the floor, what gets paid and how a lying machine is caught: the whole mechanism, written out.', ...HOME_CARD),
};

export default function Docs() {
  const md = readFileSync(join(process.cwd(), 'src/data/mechanism.md'), 'utf8');
  const { nodes, headings } = render(md.replace(/^# .*\n+/, '').split('\n## Changelog')[0], figures);
  const keys: [string, string, string][] = [['19,200', '', 'seats in GLM-5.2'], ['20', ' MB', 'in one seat, at 4-bit'], ['18.5', ' GB', 'stays on your floor'], ['12', ' KB', 'each way, per call'], ['120', ' bytes', 'in a tally that pays a seat']];
  return (
    <>
      <Nav solid />
      <main className={s.docs}>
        <header className={s.head}>
          <Photo name="limb" className={s.photo} />
          <div className="wrap over">
            <p className="kicker">Docs</p>
            <h1 className="display" data-r=""><Words>How Quorum works.</Words><br /><span className="lit"><Words>Seats, tabs and tallies.</Words></span></h1>
            <dl className={s.keys} data-kids="">
              {keys.map(([v, u, l]) => (
                <div key={l}><dt>{l}</dt><dd><Roll value={v} />{u && <small>{u.trim()}</small>}</dd></div>
              ))}
            </dl>
          </div>
        </header>
        <div className={`wrap ${s.grid}`}>
          <Toc items={headings.filter((h) => h.level === 2).map((h) => ({ id: h.id, text: h.text.replace(/^\d+\.\s*/, '') }))} />
          <article className={s.prose}>{nodes}</article>
        </div>
      </main>
      <Footer />
    </>
  );
}
