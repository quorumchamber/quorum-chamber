'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { drawTale, type Told } from '@/lib/tale-picture';
import type { Ask, Kind, Tell } from '@/lib/tale.worker';
import { step } from '@/lib/step';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Picture } from './Picture';
import { Words } from './Words';
import s from './Tale.module.css';

/** What one transaction may spend, the model's layers, and the experts in each. */
const MOST = 1_400_000, LAYERS = 3, EXPERTS = 8, WORDS = 60;
/** Each opening in the model's own tokens, and a seed it tells well from. */
const OPENINGS: { text: string; tokens: number[]; seed: number }[] = [
  { text: 'Once upon a time there was a king who', tokens: [1767, 494, 65, 309, 240, 112, 65, 281, 192], seed: 3 },
  { text: 'Long ago, in a little house at the edge of the forest, there lived', tokens: [22, 239, 291, 51, 5, 103, 65, 270, 501, 167, 66, 127, 40, 330, 95, 66, 772, 5, 240, 775], seed: 2 },
  { text: 'The youngest son set out into the wide world, and', tokens: [147, 1399, 472, 486, 199, 236, 66, 1859, 662, 5, 76], seed: 2 },
  { text: 'One winter evening the old woman said to her daughter, "', tokens: [1390, 1452, 180, 857, 66, 317, 517, 166, 81, 125, 554, 5, 151], seed: 2 },
];
type Done = { kind: Kind; units: number; piece: string };
const n = (v: number) => v.toLocaleString('en-US');
const whole = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''), hex = (b: Uint8Array) => whole(b).slice(0, 8);
/** A tale's address: which first line and which seed, so whoever opens it gets the same tale. */
const mark = (at: number, dice: Uint8Array) => history.replaceState(null, '', `#l=${at}&s=${whole(dice)}`);
function marked(): { at: number; dice: Uint8Array } | null {
  const m = /^#l=([0-3])&s=([0-9a-f]{64})$/.exec(window.location.hash);
  return m ? { at: Number(m[1]), dice: Uint8Array.from(m[2].match(/../g)!, (x) => parseInt(x, 16)) } : null;
}

export function Tale() {
  const [ready, setReady] = useState(false), [broke, setBroke] = useState(false), [pick, setPick] = useState(0), [seed, setSeed] = useState<Uint8Array | null>(null);
  const [text, setText] = useState(''), [steps, setSteps] = useState<Done[]>([]), [woke, setWoke] = useState<number[]>([]), [heat, setHeat] = useState<number[]>(() => Array(LAYERS * EXPERTS).fill(0));
  const [telling, setTelling] = useState(false), [before, setBefore] = useState<string | null>(null);
  const w = useRef<Worker | null>(null), runs = useRef(0), test = useRef(false), last = useRef('');

  const tell = useCallback((at: number, dice: Uint8Array, again = false) => {
    runs.current += 1;
    setPick(at); setSeed(dice); setText(''); setSteps([]); setWoke([]); setHeat(Array(LAYERS * EXPERTS).fill(0)); setTelling(true); last.current = '';
    setBefore(again ? text : null);
    const ask: Ask = { do: 'tell', run: runs.current, start: OPENINGS[at].tokens, seed: dice, words: WORDS };
    w.current?.postMessage(ask);
  }, [text]);

  useEffect(() => {
    test.current = new URLSearchParams(window.location.search).has('test');
    if (!test.current) step(matchMedia('(pointer: coarse)').matches ? 'tale-phone' : 'tale');
    const worker = new Worker(new URL('../lib/tale.worker.ts', import.meta.url), { type: 'module' });
    w.current = worker;
    worker.onerror = () => setBroke(true);
    worker.onmessage = ({ data }: MessageEvent<Tell>) => {
      if (data.at === 'ready') { setReady(true); return; }
      if (data.run !== runs.current) return;
      if (data.at === 'broke') { setBroke(true); setTelling(false); return; }
      if (data.at === 'end') { setTelling(false); return; }
      const piece = data.text.slice(last.current.length);
      last.current = data.text;
      setText(data.text);
      setSteps((a) => [...a, { kind: data.kind, units: data.units, piece }]);
      if (data.woke.length) {
        setWoke(data.woke);
        setHeat((h) => { const next = h.slice(); data.woke.forEach((e, i) => { next[Math.floor(i / 2) * EXPERTS + e] += 1; }); return next; });
      }
      if (data.over) setTelling(false);
    };
    worker.postMessage({ do: 'load' } satisfies Ask);
    return () => worker.terminate();
  }, []);

  useEffect(() => {
    if (!ready || seed) return;
    const sent = marked();
    if (sent && !test.current) step('talelink');
    if (sent) tell(sent.at, sent.dice); else tell(0, new Uint8Array(32).fill(OPENINGS[0].seed));
  }, [ready, seed, tell]);

  const choose = (at: number) => { const dice = new Uint8Array(32).fill(OPENINGS[at].seed); mark(at, dice); tell(at, dice); };
  const another = () => { if (!test.current) step('told'); const dice = crypto.getRandomValues(new Uint8Array(32)); mark(pick, dice); tell(pick, dice); };
  const again = () => seed && tell(pick, seed, true);

  const said = steps.filter((x) => x.kind === 'said'), now = steps[steps.length - 1], most = steps.reduce((m, x) => Math.max(m, x.units), 0);
  const opening = OPENINGS[pick].text, start = text.slice(0, Math.min(text.length, opening.length)), rest = text.slice(start.length), newest = now?.kind === 'said' ? now.piece : '';
  const body = rest.slice(0, rest.length - newest.length), hottest = Math.max(1, ...heat), same = before !== null && !telling ? before === text : null;
  const told = useMemo<Told | null>(() => (!telling && seed && said.length && text ? { opening, text: text.trimEnd(), transactions: steps.length, most, seed: whole(seed) } : null), [telling, seed, said.length, text, opening, steps.length, most]);
  const drawn = useCallback((c: HTMLCanvasElement, face: string) => told && drawTale(c, told, face), [told]);

  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>A storyteller</Words></span> <span className="lit"><Words>in one Solana program.</Words></span></h1>
            <p className="lede">GLM-5.2 calls on a few of its 19,200 experts for every word. This storyteller works the same way, small enough to fit inside one program file: 8 experts in each of 3 layers, two of them called on per word, 1.1 million parameters in whole numbers. Your browser runs that file to write each word.</p>
          </header>

          <div className={s.openings} role="radiogroup" aria-label="How the tale begins">
            {OPENINGS.map((o, i) => <button key={o.text} type="button" role="radio" aria-checked={pick === i} disabled={!ready} onClick={() => choose(i)}>{o.text.replace(/ "$/, ' “')}…</button>)}
          </div>

          <section className={s.stage} aria-label="The tale">
            <div className={s.story} aria-live="polite">
              <p><span className={s.start}>{start}</span>{body}<span className={s.newest}>{newest}</span>{telling && <i className={s.caret} aria-hidden="true" />}</p>
              {broke && <p className={s.broke}>This browser couldn’t run it. A current Chrome, Edge, Firefox or Safari can.</p>}
            </div>

            <aside className={s.side}>
              <p className={s.count}><b>{n(steps.length)}</b> <span>transactions so far: one to open the tale, {n(steps.filter((x) => x.kind === 'read').length)} to read the opening, {n(said.length)} for words of its own</span></p>
              <p className={s.units}><b>{n(now?.units ?? 0)}</b> <span>compute units for the last one, of the {n(MOST)} a transaction may use</span></p>
              <div className={s.meter} aria-hidden="true"><i style={{ width: `${((now?.units ?? 0) / MOST) * 100}%` }} /></div>

              <div className={s.experts} role="img" aria-label={woke.length ? `Experts called on for the last word: ${[0, 1, 2].map((l) => `layer ${l + 1}, ${woke[2 * l] + 1} and ${woke[2 * l + 1] + 1}`).join('; ')}.` : 'No word yet.'}>
                {[0, 1, 2].map((l) => (
                  <div key={l} className={s.layer}>
                    <span>Layer {l + 1}</span>
                    <div>{Array.from({ length: EXPERTS }, (_, e) => {
                      const on = woke[2 * l] === e || woke[2 * l + 1] === e, h = heat[l * EXPERTS + e];
                      return <i key={e} data-on={on || undefined} style={{ ['--h' as string]: (h / hottest).toFixed(3) }} title={`Expert ${e + 1}: called on ${n(h)} ${h === 1 ? 'time' : 'times'} in this tale`} />;
                    })}</div>
                  </div>
                ))}
                <p>Lit: the two experts each layer called on for the last word. Shade: how often each was called in this tale.</p>
              </div>
            </aside>
          </section>

          <div className={s.bars} aria-hidden="true" title={`The most any transaction used: ${n(most)} compute units`}>
            {steps.map((x, i) => <i key={i} data-kind={x.kind} data-now={i === steps.length - 1 || undefined} style={{ height: `${(x.units / MOST) * 100}%` }} title={`${i === 0 ? 'Open the tale' : x.kind === 'read' ? `Read “${x.piece.trim()}”` : `Write “${x.piece.trim() || 'the end'}”`}: ${n(x.units)} compute units`} />)}
            <b className={s.limit}><span>{n(MOST)}, the most one transaction may use</span></b>
          </div>

          <section className={s.act} aria-label="Tell another">
            <div>
              <button type="button" className="btn btn-primary" disabled={!ready || telling} onClick={another}>Another tale</button>
              <button type="button" className="btn btn-ghost" disabled={!ready || telling || !seed} onClick={again}>Tell this one again</button>
            </div>
            <p role="status">{same === true ? 'Same seed, same tale, to the last letter. Anyone who knows the seed can check every word.' : same === false ? 'The tale came out different. That shouldn’t happen.' : seed ? <>Its dice are thrown from the seed <span className="mono">{hex(seed)}…</span> and the number of the word, so the same seed always tells the same tale.</> : 'Loading the program file.'}</p>
          </section>

          {told && seed && (
            <Picture className={`panel ${s.picture}`} draw={drawn} name="quorum-tale.png" url={`https://quorumchamber.com/tale/#l=${pick}&s=${whole(seed)}`} title="Keep this tale" note="A small model. The program ran in your browser."
              label={`A Solana program wrote me a tale. ${told.text}`} text={'A Solana program wrote me a fairy tale, one transaction a word. Open the link and the same seed tells it to you again. @quorumchamber'}>
              The link carries the seed, so whoever opens it watches the program write this same tale again, word for word.
            </Picture>
          )}

          <section className={s.how} aria-labelledby="how">
            <h2 id="how">Three kinds of transaction</h2>
            <ol>
              <li><h3>Open the tale</h3><p>An account holds the tale: the seed, the text so far, and what the model has read, so the next word can build on it.</p></li>
              <li><h3>Hand it the beginning</h3><p>Your opening goes in one piece at a time. Each one runs the whole model, so it knows what came before.</p></li>
              <li><h3>Let it write</h3><p>It picks the next word with two experts in each layer and every number whole, so any computer gets the same answer.</p></li>
            </ol>
            <p className={s.go}><Link href="/sit/" className="btn btn-primary">Take a seat in GLM-5.2</Link></p>
          </section>

          <p className={s.note}>Your browser runs the program file, built for Solana’s virtual machine, on a small copy of that machine that counts compute units the way a validator does. It isn’t on a chain yet. The model is small and learned from twenty fairy-tale books in the public domain, so its tales wander. GLM-5.2 is far too big for this; its seats run on people’s computers.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
