import Link from 'next/link';
import type { Note } from '@/lib/notes';
import { CopyLine } from './CopyLine';
import s from './Ours.module.css';

/** Our own answer to a question about Quorum, in the model's place, and where to go on from it. */
export function Ours({ note: { says, to, copy } }: { note: Note }) {
  return (
    <div className={s.ours}>
      <p className={s.says}>{says}</p>
      {copy && <CopyLine text={copy} label="Copy the token’s address" />}
      {to.length > 0 && <p className={s.to}>{to.map(([label, href], i) => <Link key={href} href={href} className={`btn ${i ? 'btn-ghost' : 'btn-primary'}`}>{label}</Link>)}</p>}
      <p className={s.by}>We wrote this answer. The model was trained before there was a Quorum, so it would be guessing.</p>
    </div>
  );
}
