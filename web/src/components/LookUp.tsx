'use client';

import { useMemo, useState } from 'react';
import { lookUp, restsOn, urlOf, type Found } from '@/lib/lookup';
import { step } from '@/lib/step';
import s from './LookUp.module.css';

/** Letters of Wikipedia the model is given: about 400 tokens. */
const MOST = 1500;

/** Under an answer to a question of fact. The visitor's own browser finds the passages, once this is pressed and not before, and the model answers once more from them. */
export function LookUp({ q, busy, onFound }: { /** What to search for. */ q: string; busy: boolean; onFound: (f: Found) => void }) {
  const [is, setIs] = useState<'idle' | 'looking' | 'none' | 'failed'>('idle');
  const go = async () => {
    step('lookup');
    setIs('looking');
    try { const f = await lookUp(q, MOST, AbortSignal.timeout(12_000)); if (f) onFound(f); else setIs('none'); } catch { setIs('failed'); }
  };
  if (is === 'none') return <p className={s.row}>Wikipedia has nothing on this.</p>;
  return (
    <p className={s.row}>
      <button type="button" className="btn btn-ghost" disabled={busy || is === 'looking'} onClick={() => void go()}>{is === 'looking' ? 'Looking it up' : 'Look it up'}</button>
      <span role="status">{is === 'failed' ? 'Wikipedia didn’t answer. Try again in a moment.' : 'Your browser searches Wikipedia, and the model answers again from what it finds.'}</span>
    </p>
  );
}

const names = (found: Found) => found.from.map(({ title, url }, i) => <span key={title}>{i === 0 ? '' : i === found.from.length - 1 ? ' and ' : ', '}<a href={url} target="_blank" rel="noreferrer">{title}</a></span>);

/** In place of what the visitor typed: the articles, and what was cut from them. */
export const Read = ({ found }: { found: Found }) => (
  <div className={s.read}>
    <p>Look it up</p>
    <p className={s.from}>Found on Wikipedia, in {names(found)}</p>
    <details><summary>What it was given to read</summary>{found.text.split('\n\n').map((block) => { const [title, ...rest] = block.split('\n'); return <div key={title}><b>{title}</b>{rest.map((t, i) => <p key={i}>{t}</p>)}</div>; })}<small>Wikipedia’s text is under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>, shortened here.</small></details>
  </div>
);

/** The sentence the answer seems to come from, to check it against. */
export function RestsOn({ q, answer, found, told }: { q: string; answer: string; found: Found; /** The names it brought along are pointed out already. */ told: boolean }) {
  const on = useMemo(() => restsOn(q, answer, found), [q, answer, found]);
  if (!on && told) return null;
  return (
    <figure className={s.on}>
      {on ? <><blockquote cite={urlOf(on.title)}>{on.sentence}</blockquote><figcaption>The line closest to this answer, from <a href={urlOf(on.title)} target="_blank" rel="noreferrer">{on.title}</a> on Wikipedia</figcaption></> : <figcaption>No line it read has a name or a number from this answer in it. Check this one yourself.</figcaption>}
    </figure>
  );
}
