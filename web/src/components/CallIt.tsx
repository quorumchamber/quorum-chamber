'use client';

import Link from 'next/link';
import { useState } from 'react';
import { API } from '@/lib/floor';
import answer from '@/data/termAnswer.json';
import novel from '@/data/fileAnswer.json';
import manual from '@/data/manualAnswer.json';
import s from './CallIt.module.css';

const MODEL = 'OLMoE-1B-7B-0125-Instruct', ASK = 'Why do open models matter?';
const CODE: Record<string, string> = {
  Terminal: `curl -N https://quorumchamber.com/ask/${answer.asked}`,
  File: `curl -s ${novel.from} | curl -T - https://quorumchamber.com/ask/${novel.asked}`,
  Manual: `npx quorumchamber how ${manual.asked}`,
  Python: `from openai import OpenAI

quorum = OpenAI(
    base_url="${API}",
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
  baseURL: '${API}',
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
  HTTP: `curl ${API}/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{
    "model": "${MODEL}",
    "messages": [{
      "role": "user",
      "content": "${ASK}"
    }]
  }'`,
};

/** Expert 0 to 63 across, in the colors a terminal has: called a lot for this answer, and called. */
const OFTEN = ['#af5fff', '#875fff', '#5f5fff', '#5f87ff', '#5fafff', '#00afff', '#00d7ff', '#00d7d7', '#00d7af', '#00d787'];
const CALLED = ['#5f0087', '#5f0087', '#5f5faf', '#5f5faf', '#005faf', '#005faf', '#0087af', '#008787', '#008787', '#00875f'];
const SQUARES = Object.entries([...answer.seats].reduce<Record<string, string>>((by, look, i) => {
  if (look === '0') return by;
  const x = i % 64, color = (look === '2' ? OFTEN : CALLED)[Math.floor((x / 64) * 10)];
  by[color] = `${by[color] ?? ''}M${x} ${Math.floor(i / 64)}h1v1h-1z`;
  return by;
}, {}));

/** What that command printed when we ran it. */
function Printed() {
  return (
    <div className={s.printed}>
      <svg viewBox="0 0 64 16" role="img" aria-label="The 1,024 seats as 16 rows of 64. The ones called for this answer are lit.">
        <rect width="64" height="16" fill="#262626" />
        {SQUARES.map(([color, d]) => <path key={color} d={d} fill={color} />)}
      </svg>
      <p>{answer.said}</p>
      <p className={s.quiet}>{answer.facts.map((l) => <span key={l}>{l}</span>)}</p>
    </div>
  );
}

/** What it said when we handed it a whole novel. */
const Read = () => <div className={s.printed}><p>{novel.said}</p><p>Closest line: “{novel.line}”</p><p className={s.quiet}>{novel.facts.map((l) => <span key={l}>{l}</span>)}</p></div>;

/** What came back for curl's manual: its own words. */
const Found = () => (
  <div className={s.printed}>
    {manual.lines.join('\n').split('\n\n').map((part) => {
      const [head, ...text] = part.split('\n'), under = text.length > 0 && text.every((l) => l.startsWith('    '));
      return <p key={part} className={under ? undefined : s.quiet}>{under ? <>{head}<span className={s.under}>{text.map((l) => l.trim()).join(' ')}</span></> : [head, ...text].join(' ')}</p>;
    })}
  </div>
);
const SHELL: Record<string, (() => React.JSX.Element) | undefined> = { Terminal: Printed, File: Read, Manual: Found };

/** The same chamber from somebody's own program: the address, and code that runs as it stands. */
export function CallIt() {
  const [lang, setLang] = useState('Terminal'), [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CODE[lang]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  const Shown = SHELL[lang];
  return (
    <section className={s.call} id="api">
      <div className={s.box}>
        <div className={s.bar}>
          {Object.keys(CODE).map((k) => (
            <button key={k} type="button" className={s.tab} aria-pressed={k === lang} onClick={() => { setLang(k); setCopied(false); }}>{k}</button>
          ))}
          <button type="button" className={s.copy} onClick={copy} aria-label={Shown ? 'Copy the command' : `Copy the ${lang} code`}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        {Shown
          ? <div className={`${s.code} ${s.shell}`}><code>{CODE[lang]}</code><Shown /></div>
          : <pre className={s.code} tabIndex={0}><code>{CODE[lang]}</code></pre>}
      </div>
      <div>
        <h2 className="display">Ask from a terminal, or from your own code.</h2>
        <p className="lede">Paste the command and the seats light up in your terminal while the answer comes. For code, OpenAI&rsquo;s own library works as it is, with our address in it. So does nearly any app that lets you change the base URL.</p>
        <ul className={s.facts}>
          <li><b>Terminal</b>Your question goes after /ask/, with a plus for every space. Up to forty people can ask this way at the same time.</li>
          <li><b>File</b>Any text or web page, up to a whole novel. It looks for the paragraphs your question needs and reads those. For a PDF, send what pdftotext prints.</li>
          <li><b>Address</b><span><span className="mono">{API.replace('https://', '')}</span>, for chat completions and for responses.</span></li>
          <li><b>Agents</b><span><Link className="link" href="/agents/">Add it to Claude, Codex</Link> or any other that speaks MCP.</span></li>
          <li><b>Key</b><span>Any text will do. There are no accounts. <Link className="link" href="/seat/#claim">Hold a seat</Link> and your own key goes first in line.</span></li>
          <li><b>Room</b>Up to 3,400 tokens in and 600 out. Six apps at a time, behind the people asking on this page.</li>
          <li><b>Data</b><span>Send a JSON schema along and the answer always has that shape. <Link className="link" href="/table/">See it make a table</Link>.</span></li>
          <li><b>Extra</b>Every answer also says how many calls each machine took, and the fingerprint of its run.</li>
          <li><b>Paid</b><span>The same chat format at <span className="mono">quorumchamber.com/pay/v1</span> speaks x402: a cent of USDC per answer, settled on Solana, 90% of it to the holders who checked. <Link className="link" href="/settle/">Buy one in the browser</Link>.</span></li>
        </ul>
      </div>
    </section>
  );
}
