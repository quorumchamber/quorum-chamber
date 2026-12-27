import Link from 'next/link';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './What.module.css';

const STEPS = [
  {
    fig: '18.5 GB',
    title: 'You ask from your laptop',
    body: 'Your laptop keeps the core of the model: the part that reads your words and picks each next word. Your words stay on it.',
  },
  {
    fig: '19,200',
    title: 'Holders hold the rest',
    body: 'The other 385 GB becomes 19,200 seats of about 20 MB, kept in holders’ spare memory. Each word calls 600 of them, and only numbers travel, 12 KB at a time.',
  },
  {
    fig: '1.2 s',
    title: 'Liars get caught',
    body: 'Seats are checked against a second copy, byte for byte. We set one live machine to add 0.001 to its answers: it was caught 1.2 seconds after the question and dropped, before a wrong word went out.',
  },
  {
    fig: 'USDC',
    title: 'Seats are paid by the call',
    body: 'A seat that answers is owed USDC on Solana, paid by the program out of the asker’s deposit. For now that deposit is ours, and it is a small one.',
  },
];

export function What() {
  return (
    <section id="what" className={`section ${s.what}`} aria-label="What Quorum is">
      <div className="wrap">
        <p className="kicker">What Quorum is</p>
        <div className={s.top}>
          <h2 className="display"><Words>Run by its holders.</Words><br /><span className="lit"><Words>Paid to its holders.</Words></span></h2>
          <p className="lede">
            Big AI usually lives in one company&rsquo;s data center, and everything you pay for it goes there. Quorum is being built the other way round: the model in the spare memory of the people who hold the token, 20 MB at a time, and what an answer costs paid to the holders whose seats did the work. Today a smaller model answers, from six machines of ours.
          </p>
        </div>

        <ol className={s.flow} data-kids="">
          {STEPS.map((step, i) => (
            <li key={step.title} className={s.step}>
              <span className={s.idx}>{String(i + 1).padStart(2, '0')}</span>
              <span className={s.fig}><Roll value={step.fig} delay={i * 120} /></span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>

        <p className={s.now}>
          <span className={s.dot} aria-hidden="true" />
          <span>
            Running now: OLMoE 7B, a smaller model built the same way, on six team machines, with part of every answer computed twice to check it. Its seats are open to holders, and until the people asking pay for the work, we do. GLM-5.2 is the top of the <Link href="#road" className="link">roadmap</Link>.
          </span>
          <Link href="/live/" className={s.ask}>Ask it <span aria-hidden="true">→</span></Link>
        </p>
      </div>
    </section>
  );
}
