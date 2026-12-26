import { hasAny, names, type Mark } from '@/lib/unsaid';
import s from './Unsaid.module.css';

const MOST = 6;

/** Under an answer that had something to read: what it says that stands nowhere in there. `where`: "on the page". */
export function Unsaid({ marks, answer, where }: { marks: readonly Mark[]; answer: string; where: string }) {
  const all = names(marks);
  if (!all.length) return hasAny(answer) && !/\b(does|do|did|is|was)(n[’']t| not) (explicitly |directly |specifically )?(mention|say|state|specify|give|provide|contain|name|include|explicit)/i.test(answer) ? <p className={s.all}>Every name and number here is {where}, though it can still have picked the wrong one.</p> : null;
  return (
    <p className={s.off}>
      <span>Not {where}: {all.slice(0, MOST).map((n, i, a) => <span key={n}>{i === 0 ? '' : i === a.length - 1 && all.length <= MOST ? ' and ' : ', '}<b>{n}</b></span>)}{all.length > MOST && `, and ${all.length - MOST} more`}.</span> The model brought {all.length > 1 ? 'those' : 'that'} along by itself.
    </p>
  );
}
