'use client';

import { useEffect, useMemo, useState } from 'react';
import run from '@/data/poem.json';
import { brand } from '@/lib/brand';
import { held } from '@/lib/crew';
import { spectrumRgba } from '@/lib/spectrum';
import { step } from '@/lib/step';
import { asked, said, warm } from '@/lib/warm';
import s from './Warm.module.css';

const SIZES = [8, 16, 24, 32, 64, 128], CALLS = 600, words = run.words.map((w) => w.word), second = words.indexOf('\n') + 1;
/** Over the second line, once some of the poem has been read. */
const part = (had: number[]) => { const l = had.slice(second); return Math.round((100 * l.reduce((a, b) => a + b, 0)) / (l.length * CALLS)); };
const show = (w: string) => (w === '\n' ? 'new line' : w.trim());

/** Which part of every word's experts a computer would still have in memory from the words before it. */
export function Warm() {
  const [gb, setGb] = useState(32), [extra, setExtra] = useState<number | null>(null), picks = useMemo(() => Uint8Array.from(atob(run.picks), (c) => c.charCodeAt(0)), []);
  const { seats, share } = held([{ gb, name: '' }]), had = useMemo(() => warm(picks, seats), [picks, seats]), ready = part(had), usual = useMemo(() => part(warm(picks, seats, true)), [picks, seats]);
  useEffect(() => { const v = asked(location.search); if (v === null) return; setGb(v); if (!SIZES.includes(v)) setExtra(v); }, []);
  const sizes = extra === null ? SIZES : [...SIZES, extra].sort((a, b) => a - b);
  return (
    <section id="warm" className={s.box} aria-labelledby="warm-h">
      <div className={s.told}>
        <h2 id="warm-h">How much of the next word would your computer have ready?</h2>
        <p>GLM-5.2 keeps coming back to experts it has just used. About half of them are called again within the next four words. If it picked blindly, that would be one in eight.</p>
        <div className={s.pick} role="group" aria-label="Memory in your computer">
          {sizes.map((x) => <button key={x} type="button" aria-pressed={x === gb} onClick={() => { setGb(x); step('warmed'); }}>{x} GB</button>)}
        </div>
        <p className={s.big} aria-live="polite"><b className="num">{ready}%</b><span>{`of what a word needs is there already, in a computer that holds ${Math.round(share * 100)}% of GLM-5.2.`}</span></p>
        <p className={s.acts}><a className="btn btn-ghost" href={`https://x.com/intent/post?text=${encodeURIComponent(said(gb, Math.round(share * 100), ready))}&url=${encodeURIComponent(`${brand.site}/poem/?gb=${gb}#warm`)}`} target="_blank" rel="noopener noreferrer" onClick={() => step('warmpost')}>Post my result</a></p>
        {usual < ready && <p className={s.rest}>Most caches drop whatever was used longest ago. Do that here and it is <b className="num">{usual}%</b>: a model works through its layers in turn, so the oldest expert is often the next one asked for. We keep the ones called most, counted layer by layer.</p>}
        <p className={s.rest}>The dark part has to come from somewhere else. A disk is slow. Quorum is built to ask the memory of other people’s computers instead.</p>
        <p className={s.note}>Counted over the calls GLM-5.2 made for these two lines, as if all {gb} GB were free. The figure is for the second line, once some of it has been read.</p>
      </div>
      <div className={s.chart}>
        <p>Experts already in memory, out of the 600 each word asks for</p>
        <ol className={s.rows}>
        {words.map((w, i) => <li key={i} title={`${had[i]} of ${CALLS}`}><span data-soft={w === '\n' || undefined}>{show(w)}</span><i><b style={{ width: `${(100 * had[i]) / CALLS}%`, background: spectrumRgba(i / (words.length - 1)) }} /></i><em className="num">{had[i]}</em></li>)}
        </ol>
      </div>
    </section>
  );
}
