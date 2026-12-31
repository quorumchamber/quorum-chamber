'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { API } from '@/lib/floor';
import answer from '@/data/termAnswer.json';
import novel from '@/data/fileAnswer.json';
import manual from '@/data/manualAnswer.json';
import home from '@/data/homeAnswer.json';
import s from './CallIt.module.css';

const MODEL = 'OLMoE-1B-7B-0125-Instruct', ASK = 'Why do open models matter?';
const CODE: Record<string, string> = {
  Terminal: `curl -N https://quorumchamber.com/ask/${answer.asked}`,
  'At home': `npx quorumchamber ask --home "${home.asked}"`,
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
/** A terminal's 256 colors, the way the seats were drawn for us. */
const tone = (n: number) => {
  if (n < 232) { const v = [0, 95, 135, 175, 215, 255], k = n - 16; return `rgb(${v[Math.floor(k / 36)]},${v[Math.floor(k / 6) % 6]},${v[k % 6]})`; }
  const g = 8 + (n - 232) * 10; return `rgb(${g},${g},${g})`;
};
const HOME_SQUARES = Object.entries(Array.from({ length: 1024 }, (_, i) => parseInt(home.cells.slice(i * 2, i * 2 + 2), 16)).reduce<Record<string, string>>((by, n, i) => {
  if (n === 235) return by;
  const c = tone(n);
  by[c] = `${by[c] ?? ''}M${i % 64} ${Math.floor(i / 64)}h1v1h-1z`;
  return by;
}, {}));

/** What --home printed when we ran it on a cloud machine: the same seats, called with rows of numbers. */
const AtHome = () => (
  <div className={s.printed}>
    <svg viewBox="0 0 64 16" role="img" aria-label="The 1,024 seats as 16 rows of 64. The ones this answer called are lit.">
      <rect width="64" height="16" fill="#262626" />
      {HOME_SQUARES.map(([color, d]) => <path key={color} d={d} fill={color} />)}
    </svg>
    <p>{home.said}</p>
    <p className={s.quiet}>{home.facts.map((l) => <span key={l}>{l}</span>)}</p>
  </div>
);
const SHELL: Record<string, (() => React.JSX.Element) | undefined> = { Terminal: Printed, 'At home': AtHome, File: Read, Manual: Found };

/** The same chamber from somebody's own program: the address, and code that runs as it stands. */
export function CallIt() {
  const [lang, setLang] = useState('Terminal'), [copied, setCopied] = useState(false);
  useEffect(() => {
    if (window.location.hash !== '#home') return;
    setLang('At home');
    // The answers above fill in after the page opens and push the box down, so for a few seconds it is found again each time
    // the page grows, until whoever came here scrolls for themselves.
    const box = () => document.getElementById('api-box')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    const grew = new ResizeObserver(box), stop = () => { grew.disconnect(); for (const e of ['wheel', 'touchstart', 'keydown']) window.removeEventListener(e, stop); };
    grew.observe(document.body);
    for (const e of ['wheel', 'touchstart', 'keydown']) window.addEventListener(e, stop, { passive: true });
    const end = window.setTimeout(stop, 5000);
    box();
    return () => { window.clearTimeout(end); stop(); };
  }, []);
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
      <div className={s.box} id="api-box">
        <span id="home" className={s.mark} />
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
          <li><b>At home</b>The half of the model that reads your question and writes the answer can run on your computer instead: it downloads that half once, 953 MB, and sends the seats only rows of numbers. Slower, and the words never leave.</li>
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
