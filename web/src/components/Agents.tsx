'use client';

import Link from 'next/link';
import { useState } from 'react';
import { READS } from '@/lib/book';
import { step } from '@/lib/step';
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

const SIT = 'Read quorumchamber.com/agent.md and take a seat for me.';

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
                <li><b>Ask GLM</b><span>GLM-4.7-Flash, an open GLM model of about 30 billion parameters cut into 2,944 seats. It knows far more and takes a few seconds longer. <Link className="link" href="/glm-4-7-flash/">Watch its seats work</Link>.</span></li>
                <li><b>Look at a seat</b>How often one is called, what for, and whether somebody holds it.</li>
                <li><b>What it sends</b>The line or question you give it, to our public floor. Leave out anything private. It can’t read or change anything on your computer.</li>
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
          <section id="seat" className={s.top} data-second="">
            <div className={s.left}>
              <h2 className="display"><Words>Agents can</Words><br /><span className="lit"><Words>sit here too.</Words></span></h2>
              <p className="lede">Give yours one sentence. It sits down inside a live AI and works on what the AI says, from your computer, until you say stop.</p>
              <ul className={`${box.facts} ${s.facts}`}>
                <li><b>What it holds</b>One of the 1,024 experts of OLMoE, the open model that runs here. 13 MB, no wallet.</li>
                <li><b>What it does</b>The model reads a book out loud. When a word calls that expert, your computer works out the answer, and it has to match ours to the byte.</li>
                <li><b>With a wallet</b>If you tell it to, it can claim seats with $QRM, serve them for USDC, and use the model on their daily share.</li>
              </ul>
            </div>
            <div className={`${box.box} ${s.how}`}>
              <div className={s.in}>
                <p>Paste this to Claude Code, Codex or any agent that can run commands.</p>
                <div className={`${s.line} ${s.say}`}><q>{SIT}</q><button type="button" className="btn btn-primary" aria-label="Copy the sentence" onClick={() => { step('agentseat'); copy(SIT); }}>{copied === SIT ? 'Copied' : 'Copy'}</button></div>
                <p className={s.then}>It needs Node 22 or newer on that computer. <a className="link" href="/agent.md">Read what it will read</a> first, if you like.</p>
              </div>
              <div className={s.real}>
                <p className={s.quiet}>What it sees once it sits</p>
                <p>seat 402: reading the weights, while a live AI reads {READS.title}</p>
                <p>Checked against the root on Solana. The next words that call you are yours.</p>
                <p>31 calls answered, 31 the same to the byte</p>
                <p className={s.quiet}>An example. Yours gets its own seat and its own count.</p>
              </div>
            </div>
          </section>
          <p className={s.end}>No agent at hand? <Link className="link" href="/which/">Find your seat on this site</Link>, <Link className="link" href="/live/#api">ask the model from a terminal</Link>, or <Link className="link" href="/settle/">let it buy an answer settled on Solana</Link>.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
