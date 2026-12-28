'use client';

import { useMemo } from 'react';
import { isLong, lineFor, words, type Grabbed } from '@/lib/grab';
import type { EarlyRead } from '@/lib/readEarly';
import { whence } from '@/lib/source';
import { step } from '@/lib/step';
import s from './PageBar.module.css';

/** What people ask of a whole page. */
const FIRST = ['Sum it up in three sentences.', 'What should I remember from it?', 'Explain it to a ten-year-old.'];
/** And of a project's README and documents (/repo/). */
export const OF_CODE = ['What does it do?', 'How do I install it?', 'What license is it under?'];

/** Over the question box: the page that was brought here, how far it has been read, and three things to press. */
export function PageBar({ page, read, part, ready, had, begun, busy, near, onAway, onBack }: { page: Grabbed; read: EarlyRead | null; /** What is read is a part picked for the question in the box. */ part: boolean; /** All of that part has been read, and nothing more is being typed. */ ready: boolean; /** It is part of the talk already. */ had: boolean; /** The answer has been started. */ begun: boolean; busy: boolean; /** What a question to press does. */ near: (q: string) => object; onAway: () => void; /** A pasted text, to be a message after all. */ onBack: (text: string) => void }) {
  const done = !!read && read.got >= read.of, own = !page.host, all = !isLong(page);
  const now = begun ? 'Your answer has started. Press Ask to see it.' : part ? ready ? 'It has read the part you ask about.' : read ? `Reading the part you ask about, ${read.got} of ${read.of} tokens` : '' : done ? all ? 'It has read all of it. Ask away.' : `It has read how ${own ? 'it' : 'the page'} begins, and that’s what a summary covers. Ask about anything else in there and it looks that part up.` : read ? `Reading it, ${read.got} of ${read.of} tokens` : had ? '' : `Our machines read it for your question and keep it for ten minutes at most, so ${own ? 'leave out anything' : 'bring nothing'} private.`;
  return (
    <div className={s.bar}>
      <div className={s.head}>
        <p><b>{page.title}</b><span>{page.part ? 'What you marked, ' : ''}{words(page).toLocaleString('en-US')} words{own ? page.cut ? ', the first of what you pasted' : ' you pasted' : ` from ${page.host}`}</span></p>
        {own && !had ? <button type="button" onClick={() => onBack(page.all)}>Back into the box</button> : <button type="button" onClick={onAway}>Put it away</button>}
      </div>
      {!had && <div className={s.asks}>{(page.code ? OF_CODE : FIRST).map((q) => <button key={q} type="button" disabled={busy} {...near(q)}>{q.replace(/\.$/, '')}</button>)}</div>}
      <p className={s.read} role="status">{now || '\u00a0'}</p>
    </div>
  );
}

/** Under a question: what it was asked about. */
export const PageAsked = ({ page, text }: { page: Grabbed; text?: string }) => (
  <details className={s.asked}><summary>About {page.host || page.title !== 'Your text' ? page.title : 'your text'}</summary>{text ? <div>{text.split('\n').slice(1).map((t, i) => <p key={i}>{t}</p>)}</div> : <p>What it was given before.</p>}</details>
);

/** Under an answer about one thing: the line of the page to check it against. */
export function LineOn({ page, q, answer }: { page: Grabbed; q: string; answer: string }) {
  const line = useMemo(() => lineFor(page, q, answer), [page, q, answer]), place = useMemo(() => (line && page.code ? whence(page.text, line) : null), [line, page]); if (!line) return null;
  const where = place && `${place.path}${place.lines ? `, line ${place.lines[0]}` : ''}`;
  return <figure className={s.line}><blockquote>{line}</blockquote><figcaption>{where ? <>The line closest to this answer, from {place.url ? <a href={place.url} target="_blank" rel="noreferrer" onClick={() => step('sourced')}>{where}</a> : <b>{where}</b>}</> : `The line of ${page.host ? 'the page' : 'your text'} closest to this answer`}</figcaption></figure>;
}
