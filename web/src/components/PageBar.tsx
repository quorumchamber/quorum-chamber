'use client';

import { lineFor, words, type Grabbed } from '@/lib/grab';
import type { EarlyRead } from '@/lib/readEarly';
import s from './PageBar.module.css';

/** What people ask of a whole page. */
const FIRST = ['Sum it up in three sentences.', 'What should I remember from it?', 'Explain it to a ten-year-old.'];

/** Over the question box: the page that was brought here, how far it has been read, and three things to press. */
export function PageBar({ page, read, had, busy, onAsk, onAway }: { page: Grabbed; read: EarlyRead | null; /** It is part of the talk already. */ had: boolean; busy: boolean; onAsk: (q: string) => void; onAway: () => void }) {
  const done = had || (!!read && read.got >= read.of);
  return (
    <div className={s.bar}>
      <div className={s.head}>
        <p><b>{page.title}</b><span>{page.part ? 'What you marked, ' : ''}{words(page).toLocaleString('en-US')} words from {page.host}</span></p>
        <button type="button" onClick={onAway}>Put it away</button>
      </div>
      {!had && (
        <>
          <div className={s.asks}>{FIRST.map((q) => <button key={q} type="button" disabled={busy} onClick={() => onAsk(q)}>{q.replace(/\.$/, '')}</button>)}</div>
          <p className={s.read} role="status">{done ? 'It has read how the page begins. Ask about any part of it.' : read ? `Reading it, ${read.got} of ${read.of} tokens` : 'Our machines read it for your question and keep it for ten minutes at most, so bring nothing private.'}</p>
        </>
      )}
    </div>
  );
}

/** Under a question: what it was asked about. */
export const PageAsked = ({ page, text }: { page: Grabbed; text?: string }) => (
  <details className={s.asked}><summary>About {page.title}</summary>{text ? <div>{text.split('\n').slice(1).map((t, i) => <p key={i}>{t}</p>)}</div> : <p>What it was given before.</p>}</details>
);

/** Under an answer about one thing: the line of the page to check it against. */
export function LineOn({ page, q, answer }: { page: Grabbed; q: string; answer: string }) {
  const line = lineFor(page, q, answer);
  return line ? <figure className={s.line}><blockquote>{line}</blockquote><figcaption>The line of the page closest to this answer</figcaption></figure> : null;
}
