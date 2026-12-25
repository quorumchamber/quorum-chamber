'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Came } from './Came';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import box from './CallIt.module.css';
import s from './Agents.module.css';

const AT = 'https://quorumchamber.com/mcp';
type Way = { does: string; copy: string; code?: string; steps?: string[] };
const WAYS: Record<string, Way> = {
  'Claude Code': { does: 'Run this once, then start Claude Code.', copy: 'Copy the command', code: `claude mcp add --transport http quorum ${AT}` },
  Claude: { does: 'In the Claude app or on claude.ai:', copy: 'Copy the address', steps: ['Open Customize, then Connectors.', 'Press Add, then Add custom connector.', 'Paste the address, and choose No sign-in.'], code: AT },
  Codex: { does: 'Run this once, then start Codex.', copy: 'Copy the command', code: `codex mcp add quorum --url ${AT}` },
  'Another agent': { does: 'Give it this address as a remote MCP server, also called streamable HTTP. There is nothing to sign in to.', copy: 'Copy the address', code: AT },
};
/** A real call from Claude Code, and what came back, on 25 December 2026. */
const ASKED = 'Which seat am I? I write Rust for a living and I have two cats.', SENT = 'I write Rust for a living and I have two cats.';
const BACK = [
  'Seat 843 of 1,024.',
  'The model said: "That\'s cool. It shows you have a good balance between work and personal life. Plus, cats are great at keeping you company when you\'re coding for hours."',
  'It called seat 843 for 11 of that answer\'s 33 tokens. In its answers to other lines about people, that seat works on 3% of the tokens.',
  'Of twelve subjects we tried, the model calls it most for code.',
];

export function Agents() {
  const [way, setWay] = useState('Claude Code'), [copied, setCopied] = useState('');
  const w = WAYS[way];
  const copy = (what: string) => void navigator.clipboard?.writeText(what).then(() => { setCopied(what); window.setTimeout(() => setCopied(''), 1600); }, () => {});
  return (
    <>
      <Came to="agents" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <div className={s.top}>
            <div className={s.left}>
              <h1 className="display" data-r=""><Words>Ask your AI</Words><br /><span className="lit"><Words>which seat you are.</Words></span></h1>
              <p className="lede">One address puts Quorum’s live open model in Claude, Codex or any agent that speaks MCP. No account, no key, nothing to install.</p>
              <ul className={`${box.facts} ${s.facts}`}>
                <li><b>Find a seat</b>Write one line about yourself. Your agent asks our model, and tells you which of its 1,024 experts your line calls.</li>
                <li><b>Ask the model</b>It answers live, split over six machines, and says how many seats each answer used. It’s a small model, so don’t lean on it for facts.</li>
                <li><b>Look at a seat</b>How often one is called, what for, and whether somebody holds it.</li>
                <li><b>What it sends</b>The line or question you give it, to a public demo. Leave out anything private. It can’t read or change anything on your computer.</li>
              </ul>
            </div>
            <div className={`${box.box} ${s.how}`}>
              <div className={box.bar} role="group" aria-label="Your agent">
                {Object.keys(WAYS).map((k) => <button key={k} type="button" className={box.tab} aria-pressed={k === way} onClick={() => setWay(k)}>{k}</button>)}
              </div>
              <div className={s.in}>
                <p>{w.does}</p>
                {w.steps && <ol>{w.steps.map((x) => <li key={x}>{x}</li>)}</ol>}
                <div className={s.line}><code>{w.code}</code><button type="button" className="btn btn-primary" aria-label={w.copy} onClick={() => copy(w.code!)}>{copied === w.code ? 'Copied' : 'Copy'}</button></div>
                <p className={s.then}>Then ask it</p>
                <div className={s.line}><q>{ASKED}</q><button type="button" className="btn btn-ghost" aria-label="Copy the question" onClick={() => copy(ASKED)}>{copied === ASKED ? 'Copied' : 'Copy'}</button></div>
              </div>
              <div className={s.real}>
                <p className={s.quiet}>What Claude Code sent when we asked it that</p>
                <p>{SENT}</p>
                <p className={s.quiet}>What came back</p>
                {BACK.map((l) => <p key={l}>{l}</p>)}
              </div>
            </div>
          </div>
          <p className={s.end}>No agent at hand? <Link className="link" href="/which/">Find your seat on this site</Link>, or <Link className="link" href="/live/#api">ask the model from a terminal</Link>.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
