import done from '@/data/glm-layers.json';
import { Roll } from './Roll';
import s from './Layers.module.css';

const FIRST = 3, LAYERS = 75, PER = 256;
const byLayer = new Map(done.map((d) => [d.layer, d]));
const seats = (done.length * PER).toLocaleString('en-US');
const agreement = (done.reduce((a, d) => a + d.agreement, 0) / done.length).toFixed(2);
const FACTS: Array<[string, string]> = [
  [agreement, 'agreement with the original layers, where 1 is identical'],
  ['20 MB', 'a seat, packed from 75 MB of published weights'],
  ['5 ms', 'a call on one core of a rented server, no GPU'],
];

/** How far the packing of GLM-5.2 has come, one column a layer. */
export function Layers() {
  return (
    <div className={s.box}>
      <div className={s.head}>
        <h3><Roll value={seats} /> of 19,200 <span className="nw">GLM-5.2</span> seats packed</h3>
        <p>We read each expert from the model&rsquo;s published files, pack it to 4 bits and compare its answers with the original&rsquo;s on random inputs. Every packed seat leaves a fingerprint, and all 19,200 of them add up to the one number we put on Solana on December 27.</p>
      </div>
      <div className={s.bars} role="img" aria-label={`${done.length} of GLM-5.2's ${LAYERS} expert layers are packed and checked.`}>
        {Array.from({ length: LAYERS }, (_, i) => {
          const d = byLayer.get(i + FIRST);
          return <i key={i} className={d ? s.on : undefined} style={{ ['--at' as string]: `${(i / (LAYERS - 1)) * 100}%` }} title={d ? `Layer ${d.layer}: 256 seats, agreement ${d.agreement}, fingerprint ${d.root.slice(0, 8)}…` : `Layer ${i + FIRST}: not packed yet`} />;
        })}
      </div>
      <div className={s.ends}><span>Layer 3</span><span>Layer 77</span></div>
      <dl className={s.facts}>{FACTS.map(([n, what]) => <div key={what}><dt>{n}</dt><dd>{what}</dd></div>)}</dl>
    </div>
  );
}
