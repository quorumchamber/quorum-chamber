'use client';

import { useState } from 'react';
import { RUN, WHOLE_GB } from '@/lib/fits';
import { GLM, LOOP } from '@/lib/glm';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Loop.module.css';

const { before, twice, after } = LOOP;
/** What the experts of the looped layers would take if they were layers of their own. */
const SAVED_GB = Math.round((twice * GLM.experts * 20_094_976) / 1e9);

/** One row of layers, a block each. The looped ones are in color, and a bright block is the word on its way through. */
function Layers({ laps, looped }: { laps: number; looped: boolean }) {
  return (
    <div className={`${s.row} ${looped ? s.looped : ''}`} aria-hidden="true">
      <i style={{ ['--n' as string]: before }} />
      <i className={s.lap} style={{ ['--n' as string]: twice }} />
      <i className={`${s.lap} ${s.second}`} style={{ ['--n' as string]: laps > 1 ? twice : 0 }} />
      <i style={{ ['--n' as string]: after }} />
      <b className={laps > 1 ? s.along : s.back} />
    </div>
  );
}

/** Why a looped model is deeper than what anybody stores: GLM-5.4 beside the same layers taken once. */
export function Loop() {
  const [looped, setLooped] = useState(true);
  const walked = GLM.layers + (looped ? twice : 0);
  return (
    <section className={s.loop} aria-label="What a loop does">
      <div className={s.head}>
        <h2 className="display"><Words>Twice through. Stored once.</Words></h2>
        <p className="lede">GLM-5.4 is a looped model. A word passes {before} layers, takes the next {twice} two times, and leaves through the last {after}. It gets the depth of a bigger model without the size of one.</p>
      </div>
      <figure className={s.fig}>
        <div className={s.modes} role="group" aria-label="Route">
          <button type="button" aria-pressed={!looped} onClick={() => setLooped(false)}>Straight through</button>
          <button type="button" aria-pressed={looped} onClick={() => setLooped(true)}>With the loop</button>
        </div>
        <dl className={s.rows}>
          <div>
            <dt>Layers a word goes through</dt>
            <dd><Layers laps={looped ? 2 : 1} looped={looped} /><b className="num"><Roll value={walked} live /></b></dd>
          </div>
          <div>
            <dt>Layers somebody has to hold</dt>
            <dd><Layers laps={1} looped={looped} /><b className="num">{GLM.layers}</b></dd>
          </div>
        </dl>
        <dl className={s.sums}>
          <div><dt>Calls to experts for one word</dt><dd className="num"><Roll value={looped ? RUN['5.4'].calls : RUN['5.2'].calls} live /></dd></div>
          <div><dt>Memory for the whole model</dt><dd className="num">{Math.round(WHOLE_GB)} GB</dd></div>
          <div><dt>What {twice} layers more would have added</dt><dd className="num">{SAVED_GB} GB</dd></div>
        </dl>
      </figure>
      <p className={`note ${s.note}`}>Each block is a layer, and the bright one is a word on its way. The layers in color are the ones GLM-5.4 takes twice. Straight through is how GLM-5.2 does it. Memory is for the model packed to 4 bits, and the last number counts the experts alone.</p>
    </section>
  );
}
