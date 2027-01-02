'use client';

import Script from 'next/script';
import { createElement } from 'react';
import { CopyLine } from './CopyLine';
import s from '../app/embed/embed.module.css';

const SNIPPET = '<script src="https://quorumchamber.com/ask.js" defer></script><quorum-ask></quorum-ask>';

/** The two lines a page needs, and the box they make, drawn on a plain light page the way another site would show it. */
export function EmbedDemo() {
  return (
    <>
      <Script src="/ask.js" strategy="afterInteractive" />
      <section className={s.use} aria-label="The lines to paste">
        <CopyLine text={SNIPPET} label="Copy the two lines" />
        <p className={s.hint}>Paste it where the box should sit. Add <code>model=&quot;olmoe&quot;</code> for OLMoE 7B, <code>theme=&quot;dark&quot;</code> for dark pages, <code>question=&quot;…&quot;</code> to fill the first question in.</p>
      </section>
      <section className={s.host} aria-label="The box on a light page">
        <div className={s.sheet}>
          <p className={s.kicker}>Someone&apos;s field notes</p>
          <h2>Why the night sky is dark</h2>
          <p>If the universe went on forever and was full of stars, every line of sight would end on one, and the night would be as bright as the Sun. It isn&apos;t. Ask the box below why, or ask it anything else.</p>
          {createElement('quorum-ask', { question: 'Why is the night sky dark if there are so many stars? Two sentences.' })}
        </div>
        <div className={s.dark}>
          {createElement('quorum-ask', { theme: 'dark', model: 'olmoe', question: 'Write a haiku about a lighthouse.' })}
        </div>
      </section>
    </>
  );
}
