'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { leaveAsk } from '@/lib/ask';
import s from './AskBar.module.css';

/** The live chamber's question box, on the front page. The answer is written on /live/. */
export function AskBar() {
  const [q, setQ] = useState('');
  const router = useRouter();
  return (
    <form className={s.ask} action="/live/" onSubmit={(e) => { e.preventDefault(); if (q.trim()) leaveAsk(q.trim()); router.push('/live/'); }}>
      <div className={s.bar}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask the live model" aria-label="Your question" aria-describedby="ask-note" maxLength={1200} autoComplete="off" enterKeyHint="send" />
        <button type="submit" className="btn btn-primary">Ask</button>
      </div>
      <p id="ask-note" className={s.note}>A smaller open model, OLMoE 7B, answers for now. Leave out anything private.</p>
    </form>
  );
}
