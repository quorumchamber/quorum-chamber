'use client';

import { useRef, useState } from 'react';
import { WHOLE_GB, type RunModel } from '@/lib/fits';
import { step } from '@/lib/step';
import { gbOf, likeOf, lookOf, LOOKS, sizeOf, TOKEN_BYTES, tokensAt, wordsOf } from '@/lib/talk';
import { Words } from './Words';
import s from './ChatSize.module.css';

/** What a chat of the length a visitor picks adds to the model's own size, both drawn to one scale. */
export function ChatSize({ model: { name } }: { model: RunModel }) {
  const [at, setAt] = useState(70), told = useRef(false);
  const tokens = tokensAt(at), gb = gbOf(tokens), whole = Math.round(WHOLE_GB), look = lookOf(tokens);
  const move = (v: number) => { setAt(v); if (!told.current) { told.current = true; step('chatsize'); } };
  return (
    <section id="chat" className={s.chat} aria-labelledby="chat-head">
      <div className={s.head}>
        <h2 id="chat-head" className="display"><Words>And how big does the chat get?</Words></h2>
        <p className="lede">While {name} writes, it keeps notes on every word so far. That’s the KV cache, and it sits in memory next to the model.</p>
      </div>
      <div className={s.pick}>
        <label htmlFor="chat-long"><b>{likeOf(tokens)}</b><span className="num">about {wordsOf(tokens).toLocaleString('en-US')} words</span></label>
        <input id="chat-long" className="range" style={{ '--at': at / 100 } as React.CSSProperties} type="range" min={0} max={100} value={at} onChange={(e) => move(Number(e.target.value))} aria-valuetext={`${likeOf(tokens)}, about ${wordsOf(tokens).toLocaleString('en-US')} words, ${sizeOf(gb)} of notes`} />
      </div>
      <dl className={s.rows}>
        <div data-notes="">
          <dt>Its notes on the chat</dt>
          <dd><b className="num">{sizeOf(gb)}</b><i aria-hidden="true"><u style={{ transform: `scaleX(${gb / WHOLE_GB})` }} /></i></dd>
        </div>
        <div>
          <dt>{name} itself, at 4 bits</dt>
          <dd><b className="num">{whole} GB</b><i aria-hidden="true"><u /></i></dd>
        </div>
      </dl>
      <p className={s.look}>{look ? <>For its next word it goes back to about {wordsOf(LOOKS).toLocaleString('en-US')} of those words, <b className="num">{look} of the chat</b>. A small index picks which.</> : <>For its next word it still looks at <b>all of them</b>.</>}</p>
      <p className={`note ${s.note}`}>Worked out from the settings its authors published: {Math.round(TOKEN_BYTES / 1000)} KB for every token, kept the short way they designed. Some programs keep a longer form and need more. People keep finding ways to shrink these notes, and with no notes at all the model still takes {whole} GB.</p>
    </section>
  );
}
