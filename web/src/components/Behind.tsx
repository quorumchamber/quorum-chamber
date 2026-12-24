import { Words } from './Words';
import s from './Behind.module.css';

const SOURCE = 'https://epoch.ai/data-insights/laptop-open-models-eci-gap';
/** Months between the best models there are and the best open ones under 40 billion parameters, on the trend lines Epoch AI drew on December 22, 2026. */
const GAP = [{ when: 'January 2024', months: 6.3 }, { when: 'December 2026', months: 16.2 }] as const;
const WIDE = 17;

/** How far a model that fits one laptop trails the best one, a block a month. */
export function Behind() {
  return (
    <section className={s.behind} aria-label="How far one laptop is behind">
      <div className={s.head}>
        <h2 className="display"><Words>One laptop is falling behind.</Words></h2>
        <p className="lede">Epoch AI compares the best open models that fit a 48 GB laptop with the best models there are. The laptop keeps getting smarter, and the gap keeps growing anyway.</p>
      </div>
      <dl className={s.rows}>
        {GAP.map((g, i) => (
          <div key={g.when} className={i ? s.now : undefined}>
            <dt>{g.when}</dt>
            <dd><i aria-hidden="true" style={{ ['--share' as string]: g.months / WIDE }} /><span><b className="num">{g.months}</b> months behind</span></dd>
          </div>
        ))}
      </dl>
      <p className={`note ${s.note}`}>Each block is a month. Open models under 40 billion parameters, against every model they tested; over the whole stretch the average is 11.2 months. Source: <a className="link" href={SOURCE} target="_blank" rel="noopener noreferrer">Epoch AI, December 22, 2026</a>.</p>
    </section>
  );
}
