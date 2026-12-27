'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CODE } from '@/lib/tableCode';
import s from './TablePage.module.css';

/** The table on the page, as a program would ask for it. */
export function TableCode({ columns }: { columns: readonly string[] }) {
  const [lang, setLang] = useState('Terminal'), [copied, setCopied] = useState(false), code = CODE[lang](columns);
  const copy = () => void navigator.clipboard.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {});
  return (
    <section className={s.code} aria-labelledby="code">
      <div>
        <h2 id="code">The same from a terminal or your code</h2>
        <p>Send a note as a file and the table comes back, ready to read or to open in a spreadsheet. A cell with a star isn’t in your note word for word.</p>
        <p>In a program, OpenAI’s own library works as it is, with our address in it. Say what a row looks like, and rows are what you get back, with nothing to clean up. The columns in this code are the ones you named above.</p>
        <p>Text, numbers, yes or no, lists, one of a few words: <Link className="link" href="/live/#api">the same address</Link> takes them all.</p>
      </div>
      <div className={s.box}>
        <div className={s.bar}>
          {Object.keys(CODE).map((k) => <button key={k} type="button" aria-pressed={k === lang} onClick={() => { setLang(k); setCopied(false); }}>{k}</button>)}
          <button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <pre tabIndex={0}><code>{code}</code></pre>
      </div>
    </section>
  );
}
