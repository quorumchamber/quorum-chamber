'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import kept from '@/data/typos.json';
import { brand } from '@/lib/brand';
import { told } from '@/lib/floor';
import { backTo, brought, MOST_TAKEN, penButton, type Brought } from '@/lib/pen';
import { step } from '@/lib/step';
import { CODE, isOpen, mended, readAll, sentencesOf, TRIES, type Fix } from '@/lib/typos';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './TyposPage.module.css';

const FIRST = new Map<string, readonly Fix[]>(sentencesOf(TRIES[0].text).map((x, i) => [x.text, kept.said[i]]));
const ASKED = 'I ordered the blue one but you sent me the green one. I dont mind the color, but it’s two sizes to small. How do I sent it back?';
const WROTE = ['I apologize for the confusion. I will make sure to send you the correct item this time. Please keep the item until the replacement arrives. If you need to return the green one, you can do so by following these steps:', '1. Contact our customer service department at the number on the receipt or visit our website for return instructions.\n2. Pack the item securely to prevent damage during return.\n3. Include a copy of your receipt or order confirmation with your return.\n4. Drop off the return at a local store or arrange for a free shipping label if returning online.', 'Once we receive the returned item, we will issue a refund to your original payment method. Thank you for your patience and understanding.'];
const many = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
const key = (sentence: string, f: Fix) => `${f.from}:${sentence}`;
type Mark = Fix & { key: string; was: string };

export function TyposPage() {
  const [text, setText] = useState(TRIES[0].text), [known, setKnown] = useState<ReadonlyMap<string, readonly Fix[]>>(FIRST), [mine, setMine] = useState<ReadonlySet<string>>(new Set()), [reading, setReading] = useState(false), [failed, setFailed] = useState(false), [copied, setCopied] = useState(''), [lang, setLang] = useState('Mac terminal');
  const [back, setBack] = useState<Brought | null>(null), [apart, setApart] = useState(false), [pulled, setPulled] = useState(false), [mac, setMac] = useState(false), pen = useRef<HTMLAnchorElement>(null);
  const ac = useRef<AbortController | null>(null), quiet = useRef(false), area = useRef<HTMLTextAreaElement>(null), have = useRef(new Map(FIRST)), own = useRef(false);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search), got = brought(window.name);
    quiet.current = asked.has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'typos-phone' : 'typos');
    window.name = '';
    if (got) {
      own.current = true; setText(got.text);
      if (window.opener && got.id) setBack(got);
      if (!quiet.current) step('typofrom');
    } else if (asked.has('from')) { own.current = true; setText(''); setApart(true); }
    setMac(/Mac/.test(navigator.platform));
    // React doesn't write such an address itself.
    pen.current?.setAttribute('href', penButton(location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? location.origin : brand.site));
    return () => ac.current?.abort();
  }, []);

  const some = useMemo(() => sentencesOf(text), [text]), missing = useMemo(() => some.filter((x) => !known.has(x.text)), [some, known]);
  // Whatever nobody has read yet goes to the floor: a finished sentence after a moment, one that is still being written a little later.
  useEffect(() => {
    if (!missing.length || reading || failed) return;
    const wait = window.setTimeout(async () => {
      const { signal } = (ac.current = new AbortController());
      setReading(true);
      try {
        await readAll(missing.map((x) => x.text), (body, on) => told('typos', { text: body, ...(quiet.current && { test: true }) }, on, signal), (sentence, fixes) => { have.current.set(sentence, fixes); setKnown(new Map(have.current)); });
        // A sentence too long to send is nobody's to correct.
        for (const x of missing) if (!have.current.has(x.text)) have.current.set(x.text, []);
        setKnown(new Map(have.current));
      } catch { if (!signal.aborted) setFailed(true); }
      if (!signal.aborted) setReading(false);
    }, missing.length === 1 && isOpen(text, missing[0]) ? 1500 : 450);
    return () => window.clearTimeout(wait);
  }, [missing, reading, failed, text]);

  const curly = /’/.test(text) || !/'/.test(text), marks: Mark[] = some.flatMap((x) => (known.get(x.text) ?? []).map((f) => ({ ...f, now: curly ? f.now.replace(/'/g, '’') : f.now, from: x.from + f.from, to: x.from + f.to, was: x.text.slice(f.from, f.to), key: key(x.text, f) })));
  const on = marks.filter((m) => !mine.has(m.key)), words = text.match(/\S+/g)?.length ?? 0, touched = on.reduce((n, m) => n + (m.was ? m.was.split(/\s+/).length : 0), 0);
  const change = (v: string, theirs = true) => {
    if (theirs && !own.current) { own.current = true; if (!quiet.current) { step('typoed'); step('typoown'); } }
    setText(v); setFailed(false); setApart(false); setBack(null); setCopied('');
  };
  const pick = (t: string) => { own.current = false; if (!quiet.current) step('typoed'); change(t, false); };
  const clear = () => { change('', false); area.current?.focus(); };
  const keep = (k: string) => setMine((was) => { const now = new Set(was); if (!now.delete(k)) now.add(k); return now; });
  const copy = async (what: string, as: string) => {
    try { await navigator.clipboard.writeText(what); setCopied(as); window.setTimeout(() => setCopied(''), 1600); if (as === 'text' && !quiet.current) step('typotake'); } catch { setCopied(''); }
  };
  /** Into the box it came from. That page says it has them, and this window is not needed any more. */
  const put = () => {
    const to = window.opener as Window | null;
    if (!back || !to) return setBack(null);
    const heard = (m: MessageEvent) => { if (m.source === to && m.data?.typos === back.id) { window.removeEventListener('message', heard); window.close(); } };
    window.addEventListener('message', heard);
    to.postMessage({ typos: back.id, back: backTo(back.text, on) }, back.origin);
    if (!quiet.current) step('typoback');
    window.setTimeout(() => { window.removeEventListener('message', heard); setBack(null); setCopied('gone'); }, 1500);
  };
  const status = apart ? 'That site keeps its windows apart. Copy your text there and paste it here.' : copied === 'gone' ? 'That page didn’t answer. Copy the text instead.' : failed ? 'The live chamber didn’t answer. Give it a minute, then change a letter.' : reading || missing.length ? 'Reading…' : !words ? '' : on.length ? `${many(on.length, 'typo')}. The other ${many(words - touched, 'word')} stay as they are.` : `No typos in ${many(words, 'word')}.`;

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Fix my typos.</Words></span> <span className="lit"><Words>Don’t rewrite me.</Words></span></h1>
            <p className="lede">Ask a chatbot to fix a typo and you may get a different letter back. Here a live open model marks the words that are wrong, and has no way to touch the others.</p>
          </header>

          <div className={s.desk}>
            <div className={s.sheet}>
              <p className={s.tries}>{TRIES.map((t) => <button key={t.name} type="button" aria-pressed={t.text === text} onClick={() => pick(t.text)}>{t.name}</button>)}<button type="button" aria-pressed={!TRIES.some((t) => t.text === text)} onClick={clear}>Your own</button></p>
              <div className={s.paper}>
                <Marked text={text} marks={marks} mine={mine} unread={reading ? missing : []} />
                <textarea ref={area} value={text} maxLength={MOST_TAKEN} readOnly={!!back} spellCheck={false} autoCorrect="off" aria-label="Your text" placeholder="Write or paste something here" onChange={(e) => change(e.target.value)} />
              </div>
              <p className={s.where}>{back ? `From ${back.origin.replace(/^https?:\/\/(www\.)?/, '')}. Take back what you don’t want changed, then send the rest.` : 'Each sentence goes to our floor as soon as you finish it.'}</p>
            </div>

            <div className={s.side}>
              <p role="status" className={s.status}>{status}</p>
              <ul className={s.fixes}>
                {marks.map((m) => (
                  <li key={`${m.from}-${m.key}`} data-mine={mine.has(m.key) ? '' : undefined}>
                    <span>{m.was ? <del>{m.was}</del> : <i>missing</i>} <ins>{m.now || 'once is enough'}</ins></span>
                    <button type="button" onClick={() => keep(m.key)} aria-label={mine.has(m.key) ? `Correct “${m.was}” after all` : `Keep “${m.was}”`}>{mine.has(m.key) ? 'Correct it' : 'Keep mine'}</button>
                  </li>
                ))}
              </ul>
              {back && <button type="button" className={`btn btn-primary ${s.copy}`} disabled={!!missing.length || !on.length} onClick={put}>Put it right where I wrote it</button>}
              {words > 0 && <button type="button" className={`btn ${back ? 'btn-ghost' : 'btn-primary'} ${s.copy}`} disabled={!!missing.length && !failed} onClick={() => void copy(mended(text, on), 'text')}>{copied === 'text' ? 'Copied' : on.length ? 'Copy it without the typos' : 'Copy it'}</button>}
            </div>
          </div>

          <section className={s.button} aria-labelledby="button">
            <div>
              <h2 id="button">Fix it where you write it</h2>
              <p>Drag this up to your bookmarks bar, once. While you’re writing on a web page, press it. Your text opens here with the typos marked, and one more press puts them right in the box you came from.</p>
            </div>
            <div className={s.pull}>
              {/* The real thing: dragged up, it is the bookmark. */}
              <a ref={pen} className={s.grab} draggable onClick={(e) => { e.preventDefault(); setPulled(true); }}><i aria-hidden="true" />Fix my typos</a>
              <p role="status">{pulled ? 'Here it does nothing. Drag it up to the bar, then press it while you write somewhere.' : `No bar up there? Press ${mac ? '⌘ Shift B' : 'Ctrl Shift B'}.`}</p>
            </div>
          </section>

          <section className={s.same} aria-labelledby="same">
            <div>
              <h2 id="same">We asked the same model in words</h2>
              <p>“Fix the typos in this text. Change nothing else.” Then came the letter of a customer, and the model answered it as the shop.</p>
              <p>A chatbot can only correct a text by writing all of it again. Whatever it writes, it can change.</p>
            </div>
            <div className={s.pair}>
              <figure>
                <figcaption><b>1.9 seconds</b> Marked, as on this page</figcaption>
                <p className={s.said}>I ordered the blue one but you sent me the green one. I <Pen was="dont" now="don’t" /> mind the color, but it’s two sizes <Pen was="to" now="too" /> small. How do I <Pen was="sent" now="send" /> it back?</p>
              </figure>
              <figure data-told="">
                <figcaption><b>11.0 seconds</b> Asked in words</figcaption>
                <div className={s.said}>{WROTE.map((p) => <p key={p}>{p}</p>)}</div>
              </figure>
            </div>
          </section>

          <section className={s.how} aria-labelledby="how">
            <div>
              <h2 id="how">It reads your text. It doesn’t write one</h2>
              <p>Your text is laid down as if the model had just written it. One pass over a sentence shows what it would have put at every word.</p>
              <p>Where that is your own word spelled right, it gets to write that one word. Where it would have liked “attracts” better than your “brings”, nobody asked. Commas and the way you talk stay yours too.</p>
              <p>On GLM-5.2 this matters even more. Every word it writes is 75 rounds to its experts, one word after the other. Reading takes a whole sentence along on the same 75.</p>
            </div>
            <div className={s.score} role="group" aria-label="Our own test">
              <h3>71 short texts with 223 typos in them</h3>
              <table>
                <thead><tr><td /><th scope="col">Typos put right</th><th scope="col">Other words changed</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Asked in words</th><td>219</td><td>75 places</td></tr>
                  <tr data-us=""><th scope="row">On this page</th><td>205</td><td>1 word</td></tr>
                </tbody>
              </table>
              <p className={s.small}>It also read 2,473 words without a typo, most of them from our own articles, and marked none. We wrote the texts ourselves and ran both on the live chamber on December 27, 2026. A small test of a small model.</p>
            </div>
          </section>

          <section className={s.code} aria-labelledby="code">
            <div>
              <h2 id="code">Whatever you just copied</h2>
              <p>Copy a text anywhere, type <code>fix</code>, paste it back. On a Mac that’s four lines, pasted in once. Nothing to install.</p>
              <p>From a program you get the text put right and a list of what was wrong. No key.</p>
            </div>
            <div className={s.box}>
              <div className={s.bar}>
                {Object.keys(CODE).map((k) => <button key={k} type="button" aria-pressed={k === lang} onClick={() => setLang(k)}>{k}</button>)}
                <button type="button" onClick={() => void copy(CODE[lang], 'code')}>{copied === 'code' ? 'Copied' : 'Copy'}</button>
              </div>
              <pre tabIndex={0}><code>{CODE[lang]}</code></pre>
            </div>
          </section>

          <dl className={s.asked}>
            <div><dt>What does it miss?</dt><dd>About one typo in twelve in our own test, mostly a good word in the wrong place, like “caring” for “carrying”. Read important things once more yourself.</dd></div>
            <div><dt>Does it know British spelling?</dt><dd>“Colour”, “organise” and “neighbours” pass. So do names, numbers, links, “thx” and “gonna”. Other languages it doesn’t know well enough: use it for English.</dd></div>
            <div><dt>Where does my text go?</dt><dd>To the machines that run our public floor, sentence by sentence. They forget each one when it has been read. This is our public floor, and holders who check its work get numbers from inside the model that can give parts of a text away. So use it for what others will read anyway, and leave passwords and secrets out.</dd></div>
            <div><dt>Where does the button work?</dt><dd>In text boxes on most sites, and in the editors with bold and lists that many of them have. A few sites keep their pages closed to other windows, and online documents draw their text themselves. There you copy and paste.</dd></div>
            <div><dt>Who does the reading?</dt><dd>OLMoE, a small open model cut into 1,024 seats on six machines of ours. Whoever <Link className="link" href="/seat/">holds seats</Link> looks over part of the work. Quorum is built to do the same with GLM-5.2, which isn’t running here yet.</dd></div>
          </dl>
        </div>
      </main>
      <Footer />
    </>
  );
}

/** A wrong word struck out, with the right one above it. */
const Pen = ({ was, now }: { was: string; now: string }) => <mark className={s.pen} data-now={now}><del>{was}</del><ins>{now}</ins></mark>;

/** The text again with nothing but the red pen on it: it lies under the one that is typed in. */
function Marked({ text, marks, mine, unread }: { text: string; marks: readonly Mark[]; mine: ReadonlySet<string>; unread: readonly { from: number; to: number }[] }) {
  const out = [], cuts = [...marks.map((m) => ({ ...m, unread: false })), ...unread.map((u) => ({ ...u, key: `u${u.from}`, now: '', was: '', unread: true }))].sort((a, b) => a.from - b.from);
  let end = 0;
  for (const m of cuts) {
    if (m.from < end) continue;
    out.push(text.slice(end, m.from), m.unread ? <span key={m.key} className={s.unread}>{text.slice(m.from, m.to)}</span> : <mark key={`${m.from}-${m.key}`} className={s.pen} data-now={m.now} data-mine={mine.has(m.key) ? '' : undefined} data-gap={m.from === m.to ? '' : undefined}>{text.slice(m.from, m.to)}</mark>);
    end = m.to;
  }
  return <div className={s.marks} aria-hidden="true">{out}{text.slice(end)}{'\n'}</div>;
}
