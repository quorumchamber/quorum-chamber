import type { Worked } from '@/lib/pencil';
import s from './WorkedOut.module.css';

const BY: Record<Worked['by'], string> = {
  count: 'Counted by your browser, and handed to the model with the question.',
  sum: 'Worked out by your browser, and handed to the model with the question.',
  size: 'Compared by your browser, and handed to the model with the question.',
  date: 'From your computer’s clock, and handed to the model with the question.',
  prime: 'Checked by your browser, and handed to the model with the question.',
};

/** Under a question that a small model tends to get wrong and any computer gets right: what the browser worked out for it. */
export function WorkedOut({ work: { by, show } }: { work: Worked }) {
  return (
    <figure className={s.work}>
      {'word' in show ? (
        <p className={s.count} aria-label={`${show.word}, ${show.says}`}>
          <span className={s.word} aria-hidden="true">{[...show.word].map((c, i) => (c === ' ' ? <i key={i} /> : <b key={i} data-on={show.at.includes(i) || undefined}>{c}</b>))}</span>
          <strong className="num" aria-hidden="true">{show.says}</strong>
        </p>
      ) : <p className={`num ${s.line}`}>{show.line}</p>}
      <figcaption>{BY[by]}</figcaption>
    </figure>
  );
}
