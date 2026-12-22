import { GLM, secsPerToken } from '@/lib/glm';
import { Roll } from './Roll';
import { Words } from './Words';
import s from './Numbers.module.css';

const bit = (lead: string) => <>{lead}<span className="nw">4-bit</span></>;

const SPEC: Array<[string, React.ReactNode]> = [
  ['Parameters', '744B'],
  ['Layers', '78: 3 dense, 75 with experts'],
  ['Experts per expert layer', '256 routed + 1 shared'],
  ['Called per token, per layer', '8'],
  ['Hidden size', '6,144'],
  ['One expert', bit('37.7M parameters, about 20 MB at ')],
  ['All routed experts', bit('19,200 seats, about 385 GB at ')],
  ['Kept on the floor', bit(`${GLM.floorGB} GB, packed twice at `)],
];

const BARS = [
  { label: 'One 25 GB laptop alone, streaming experts from disk', lo: 10, hi: 20, kind: 'Colibri README', tone: 'dim' },
  { label: 'The same laptop as a floor, 50 ms per round trip', lo: secsPerToken(50), hi: secsPerToken(50), kind: 'calculated', tone: 'mid' },
  { label: 'The same laptop as a floor, 20 ms per round trip', lo: secsPerToken(20), hi: secsPerToken(20), kind: 'calculated', tone: 'hot' },
];
const MAX = 20;

export function Numbers() {
  return (
    <section id="numbers" className={`section ${s.numbers}`}>
      <div className="wrap">
        <p className="kicker">The arithmetic</p>
        <div className={s.top}>
          <h2 className="display"><Words>A 385 GB model.</Words><br /><span className="lit"><Words>An 18.5 GB floor.</Words></span></h2>
          <p className="lede">GLM-5.2 is already built in pieces. Quorum cuts it where the model cuts itself, so each piece is small, each call is tiny, and no single machine has to hold the whole thing.</p>
        </div>
        <div className={s.grid}>
          <div className="panel">
            <h3>{GLM.name}, from its published config</h3>
            <table className="table" data-rows="">
              <tbody>{SPEC.map(([k, v]) => <tr key={k as string}><td className={s.k}>{k}</td><td>{v}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="panel">
            <h3>Seconds per token</h3>
            <div className={s.chart} data-bars="" role="img" aria-label="Seconds per generated token: one laptop alone 10 to 20 seconds; as a floor at 50 ms per round trip about 4.2 seconds; at 20 ms about 1.9 seconds.">
              {BARS.map((b) => (
                <div key={b.label} className={s.bar}>
                  <p className={s.barLabel}>{b.label}</p>
                  <div className={s.track}>
                    <span className={`${s.fill} ${s[b.tone]}`} data-fill="" style={{ width: `${(b.hi / MAX) * 100}%` }}>
                      {b.lo !== b.hi && <span className={s.lo} style={{ width: `${(b.lo / b.hi) * 100}%` }} />}
                    </span>
                    <span className={s.val}>{b.lo === b.hi ? <>≈ <Roll value={b.hi.toFixed(1)} delay={300} /> s</> : <><Roll value={b.lo} delay={300} />–<Roll value={b.hi} delay={300} /> s</>}</span>
                  </div>
                  <p className={s.kind}>{b.kind}</p>
                </div>
              ))}
            </div>
            <p className={s.call}>On paper, up to <em><Roll value={10} delay={500} />×</em> faster than the same laptop on its own. No 429 GB download.</p>
            <p className="note">Calculated as 75 round trips per token plus the floor&rsquo;s own work, which we measured at {GLM.floorSecs} s on a MacBook Pro M4. Each layer moves at most 192 KB, about 14 MB per token. Live timings are published from the first seated chamber, measured, not estimated.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
