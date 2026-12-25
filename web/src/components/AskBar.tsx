'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { leaveAsk } from '@/lib/ask';
import { STARTERS } from '@/lib/questions';
import s from './AskBar.module.css';

/** The live chamber's question box, on the front page. The answer is written on /live/. */
export function AskBar() {
  const [q, setQ] = useState('');
  const router = useRouter();
  const go = (text: string) => { if (text.trim()) leaveAsk(text.trim()); router.push('/live/'); };
  return (
    <form className={s.ask} action="/live/" onSubmit={(e) => { e.preventDefault(); go(q); }}>
      <div className={s.bar}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask the live model" aria-label="Your question" aria-describedby="ask-note" maxLength={1200} autoComplete="off" enterKeyHint="send" />
        <button type="submit" className="btn btn-primary">Ask</button>
      </div>
      <div className={s.tries} role="group" aria-label="Or ask one of these">
        <Link href="/predictable/" className={`${s.try} ${s.which}`}>How predictable are you?</Link>
        <Link href="/which/" className={`${s.try} ${s.which}`}>Which seat are you?</Link>
        {STARTERS.slice(0, 1).map((x) => <button key={x.label} type="button" className={s.try} title={x.q} onClick={() => go(x.q)}>{x.label}</button>)}
      </div>
      <p id="ask-note" className={s.note}>A smaller open model, OLMoE 7B, answers for now. Leave out anything private.</p>
    </form>
  );
}
