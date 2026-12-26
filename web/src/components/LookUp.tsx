'use client';

import { useMemo, useState } from 'react';
import { asksNow, fromBox } from '@/lib/holder';
import { lookUp, MOST_READ, restsOn, urlOf, type Found } from '@/lib/lookup';
import type { EarlyRead } from '@/lib/readEarly';
import { step } from '@/lib/step';
import s from './LookUp.module.css';

/** Under an answer to a question of fact. The visitor's own browser finds the passages, once this is pressed and not before, and the model answers once more from them. */
export function LookUp({ q, busy, onFound }: { /** What to search for. */ q: string; busy: boolean; onFound: (f: Found) => void }) {
  const [is, setIs] = useState<'idle' | 'looking' | 'none' | 'failed'>('idle');
  const go = async () => {
    step('lookup');
    setIs('looking');
    try { const f = await lookUp(q, MOST_READ, AbortSignal.timeout(12_000)); if (f) onFound(f); else setIs('none'); } catch { setIs('failed'); }
  };
  if (is === 'none') return <p className={s.row}>Wikipedia has nothing on this.</p>;
  return (
    <p className={s.row}>
      <button type="button" className="btn btn-ghost" disabled={busy || is === 'looking'} onClick={() => void go()}>{is === 'looking' ? 'Looking it up' : 'Look it up'}</button>
      <span role="status">{is === 'failed' ? 'Wikipedia didn’t answer. Try again in a moment.' : `${asksNow(q) ? 'That was from memory, and its memory is a few years old. ' : ''}Your browser searches Wikipedia, and the model answers again from what it finds.`}</span>
    </p>
  );
}

const names = (found: Found) => found.from.map(({ title, url }, i) => <span key={title}>{i === 0 ? '' : i === found.from.length - 1 ? ' and ' : ', '}<a href={url} target="_blank" rel="noreferrer">{title}</a></span>);

/** Under the box: the switch that has every question of fact looked up while it is typed, and how far that is. */
export function LookFirst({ on, set, typing, looking, none, found, read, ready, begun, soon, work }: { on: boolean; set: (is: boolean) => void; /** Something is in the box, */ typing: boolean; looking: boolean; none: boolean; found: Found | null; read: EarlyRead | null; ready: boolean; begun: boolean; /** The floor begins answers before Ask. */ soon: boolean; /** The question is one the browser works out. */ work: boolean }) {
  const about = found?.from[0]?.title.replace(/\.$/, '');
  const says = begun ? 'Your answer has started. Press Ask to see it.'
    : work ? 'Your browser works this one out and hands it over.'
    : !on ? (soon ? 'It starts on your answer while you type.' : '')
    : looking ? 'Looking it up'
    : about ? ready ? `It has read about ${about}. Press Ask.` : `Found ${about}${read ? `, reading it, ${read.got} of ${read.of} tokens` : ''}`
    : none ? 'Wikipedia has nothing on this. It answers from memory.'
    : typing ? 'This one it answers from memory.' : 'Your browser searches while you type a question of fact.';
  return (
    <div className={s.first} data-on={begun || undefined}>
      <label><input type="checkbox" role="switch" checked={on} onChange={(e) => { if (e.target.checked) step('lookfirst'); set(e.target.checked); }} /><i aria-hidden="true" />Look it up on Wikipedia first</label>
      <span role="status">{says}</span>
    </div>
  );
}

/** In place of what the visitor typed: the articles, and what was cut from them. `asked`: the question, when it was looked up before the first answer. */
export const Read = ({ found, asked }: { found: Found; asked?: string }) => (
  <div className={s.read}>
    <p>{asked ?? 'Look it up'}</p>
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
      {on ? <><blockquote cite={urlOf(on.title)}>{on.sentence.replace(/\(\s*[;,]\s*/g, '(')}</blockquote><figcaption>{fromBox(on.sentence) ? 'From the box at the top of' : 'The line closest to this answer, from'} <a href={urlOf(on.title)} target="_blank" rel="noreferrer">{on.title}</a> on Wikipedia</figcaption></> : <figcaption>No line it read has a name or a number from this answer in it. Check this one yourself.</figcaption>}
    </figure>
  );
}
