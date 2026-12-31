import Link from 'next/link';
import { run } from '@/lib/firstWord';
import { ROOMS } from '@/lib/openModels';
import { FirstWord } from './FirstWord';
import { Layers } from './Layers';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Roadmap.module.css';

const STAGES = [
  { model: 'OLMoE 7B', shape: '7B parameters · 16 layers × 64 experts', seats: 1024, state: 'Live now on six machines', live: true },
  { model: 'Qwen3 30B', shape: '30B parameters · 48 layers × 128 experts', seats: 6144, state: 'Next. First sentence said' },
  { model: 'GLM-5.2', shape: '744B parameters · 75 layers × 256 experts', seats: 19200, state: 'Open to claim on Solana, held ahead' },
  { model: 'GLM-5.4', shape: 'The same 75 × 256, 28 of them walked twice', seats: 19200, state: 'Then this one, in the same seats' },
];

export function Roadmap() {
  const max = STAGES[STAGES.length - 1].seats;
  return (
    <section id="road" className={`section ${s.road}`}>
      <div className="wrap">
        <p className="kicker">The road</p>
        <div className={s.top}>
          <h2 className="display"><Words>1,024 seats today.</Words><br /><span className="lit"><Words>19,200 at the top.</Words></span></h2>
          <p className="lede">The same chamber, the same floor, the same tallies. Each step is a bigger open model cut along its own experts, with more seats for more holders.</p>
        </div>
        <div className={s.chart} data-kids="" role="img" aria-label="Seats per model: OLMoE 7B has 1,024 and is live; Qwen3 30B has 6,144 and is next; GLM-5.2 has 19,200, and so does GLM-5.4 after it.">
          {STAGES.map((st) => (
            <div key={st.model} className={`${s.col} ${st.live ? s.live : ''}`}>
              <div className={s.barBox}>
                <div className={s.track} style={{ ['--h' as string]: `${Math.max(4, (st.seats / max) * 100)}%` }}>
                  <span className={s.seats}><Roll value={st.seats.toLocaleString('en-US')} /><span className={s.unit}> seats</span></span>
                  <span className={s.bar} />
                </div>
              </div>
              <div className={s.meta}>
                <span className={s.state}>{st.live && <i className={s.dot} />}{st.state}</span>
                <span className={s.model}>{st.model}</span>
                <span className={s.shape}>{st.shape}</span>
              </div>
            </div>
          ))}
        </div>
        <figure className={s.said}>
          <figcaption>We asked Qwen3 30B: in one sentence, why do open models matter?</figcaption>
          <blockquote>Open models matter because they promote transparency, collaboration, and accessibility, enabling broader innovation and responsible AI development.</blockquote>
          <p>Its first answer through seats. Every expert it called was cut and packed the way a holder&rsquo;s machine would keep it, 3,472 different ones, on a rented server that read them a few at a time. Its 6,144 seats open once it lives on machines big enough to answer everyone.</p>
        </figure>
        <p className={s.foot}>Seats are each model&rsquo;s routed experts, from its published config. <Link className="link" href="/models/">All {ROOMS.length} of this year&rsquo;s big open models</Link> are made of them. GLM-5.4 kept GLM-5.2’s seating plan: <Link className="link" href="/atlas/#glm-5.4">the same expert sits in all 19,200</Link>. <Link className="link" href="/live/">Talk to the live one</Link>.</p>
        <Layers />
        {(!run.draft || process.env.NODE_ENV !== 'production') && <FirstWord />}
      </div>
    </section>
  );
}
