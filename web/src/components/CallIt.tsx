'use client';

import { useState } from 'react';
import { FLOOR } from '@/lib/floor';
import s from './CallIt.module.css';

const MODEL = 'OLMoE-1B-7B-0125-Instruct', ASK = 'Why do open models matter?';
const CODE: Record<string, string> = {
  Python: `from openai import OpenAI

quorum = OpenAI(
    base_url="${FLOOR}/v1",
    api_key="none",
)
ask = {"role": "user", "content": "${ASK}"}

answer = quorum.chat.completions.create(
    model="${MODEL}",
    messages=[ask],
    stream=True,
)
for piece in answer:
    print(piece.choices[0].delta.content or "", end="", flush=True)`,
  JavaScript: `import OpenAI from 'openai';

const quorum = new OpenAI({
  baseURL: '${FLOOR}/v1',
  apiKey: 'none',
});
const ask = { role: 'user', content: '${ASK}' };

const answer = await quorum.chat.completions.create({
  model: '${MODEL}',
  messages: [ask],
  stream: true,
});
for await (const piece of answer) {
  process.stdout.write(piece.choices[0].delta.content ?? '');
}`,
  curl: `curl ${FLOOR}/v1/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{
    "model": "${MODEL}",
    "messages": [{
      "role": "user",
      "content": "${ASK}"
    }]
  }'`,
};

/** The same chamber from somebody's own program: the address, and code that runs as it stands. */
export function CallIt() {
  const [lang, setLang] = useState('Python'), [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CODE[lang]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className={s.call} id="api">
      <div className={s.box}>
        <div className={s.bar}>
          {Object.keys(CODE).map((k) => (
            <button key={k} type="button" className={s.tab} aria-pressed={k === lang} onClick={() => { setLang(k); setCopied(false); }}>{k}</button>
          ))}
          <button type="button" className={s.copy} onClick={copy} aria-label={`Copy the ${lang} code`}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <pre className={s.code} tabIndex={0}><code>{CODE[lang]}</code></pre>
      </div>
      <div>
        <h2 className="display">Call it from your own code.</h2>
        <p className="lede">The chamber takes OpenAI&rsquo;s chat format. Give a library or an app you already use this address, and the six machines answer it.</p>
        <ul className={s.facts}>
          <li><b>Address</b><span className="mono">{FLOOR.replace('https://', '')}/v1</span></li>
          <li><b>Key</b>Any text will do. There are no accounts.</li>
          <li><b>Room</b>Up to 800 tokens in and 200 out. Two apps wait in line at a time, behind the people asking on this page.</li>
          <li><b>Extra</b>Every answer also says how many calls each machine took, and the fingerprint of its run.</li>
        </ul>
      </div>
    </section>
  );
}
