'use client';

import Link from 'next/link';
import { useState } from 'react';
import { API } from '@/lib/floor';
import { ASK } from '@/lib/table';
import s from './TablePage.module.css';

/** In lines a code box has room for: a line's end reads like a blank. */
const wrapped = ASK.replace(/(.{45,68}) /g, '$1\n');
const MODEL = 'OLMoE-1B-7B-0125-Instruct', quote = (t: string) => JSON.stringify(t);
const CODE: Record<string, (columns: readonly string[]) => string> = {
  Python: (columns) => `import json
from openai import OpenAI

quorum = OpenAI(base_url="${API}", api_key="none")
note = """Paste your text here"""
columns = [${columns.map(quote).join(', ')}]
row = {"type": "object", "properties": {c: {"type": "string"} for c in columns}}
ask = """${wrapped}"""

answer = quorum.chat.completions.create(
    model="${MODEL}",
    messages=[{"role": "user", "content": note + "\\n\\n" + ask}],
    response_format={"type": "json_schema", "json_schema": {
        "name": "rows", "schema": {"type": "array", "items": row},
    }},
)
rows = json.loads(answer.choices[0].message.content)`,
  JavaScript: (columns) => `import OpenAI from 'openai';

const quorum = new OpenAI({ baseURL: '${API}', apiKey: 'none' });
const note = \`Paste your text here\`;
const columns = [${columns.map(quote).join(', ')}];
const fields = Object.fromEntries(columns.map((c) => [c, { type: 'string' }]));
const ask = \`${wrapped}\`;

const answer = await quorum.chat.completions.create({
  model: '${MODEL}',
  messages: [{ role: 'user', content: \`\${note}\\n\\n\${ask}\` }],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'rows',
      schema: { type: 'array', items: { type: 'object', properties: fields } },
    },
  },
});
const rows = JSON.parse(answer.choices[0].message.content);`,
};

/** The table on the page, as a program would ask for it. */
export function TableCode({ columns }: { columns: readonly string[] }) {
  const [lang, setLang] = useState('Python'), [copied, setCopied] = useState(false), code = CODE[lang](columns);
  const copy = () => void navigator.clipboard.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {});
  return (
    <section className={s.code} aria-labelledby="code">
      <div>
        <h2 id="code">The same from your code</h2>
        <p>Any library that speaks OpenAI’s format can send a form along. The answer is always JSON in that shape, so there is nothing to clean up. The columns in this code are the ones you named above.</p>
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
