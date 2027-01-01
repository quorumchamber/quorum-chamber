import type { ReactNode } from 'react';
import rehearsal from '@/data/rehearsal.json';
import reference from '@/data/reference.json';
import { Roll } from '../Roll';
import { AnyOrder } from './AnyOrder';
import { Awake } from './Awake';
import { LiveAudit } from './LiveAudit';
import { SeatGrid } from './SeatGrid';
import s from './figs.module.css';

function Fig({ n, title, note, children }: { n: number; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <figure className={`panel ${s.fig}`}>
      <div className={s.head}>
        <h4 className={s.title}>{title}</h4>
        <span className={s.n}>Figure {n}</span>
      </div>
      {children}
      {note && <figcaption className={s.note}>{note}</figcaption>}
    </figure>
  );
}

function Stats({ items }: { items: [ReactNode, string][] }) {
  return (
    <div className={s.stats} style={{ ['--cols' as string]: items.length }} data-kids="">
      {items.map(([big, label], i) => (
        <div key={i} className={s.stat}>
          <span className={s.statBig}>{big}</span>
          <span className={s.statLabel}>{label}</span>
        </div>
      ))}
    </div>
  );
}

const PIN = { layer: 21, expert: 7 };
const pinSeat = (PIN.layer - 3) * 256 + PIN.expert;

function Cut() {
  return (
    <Fig n={1} title="Where 744B parameters go" note={<>From GLM-5.2&rsquo;s published config, sizes at 4-bit. Each cell is one seat: 75 expert layers down, 256 experts across. Lit cells show one token picking 8 experts in every layer (illustrative routing).</>}>
      <div className={s.split} aria-hidden="true">
        <span className={s.floorSeg} />
        <span className={s.seatSeg} />
      </div>
      <div className={s.splitLabels}>
        <p style={{ margin: 0 }}><b>Your floor · 18.5&nbsp;GB</b>embeddings, attention, gates, the output head</p>
        <p style={{ margin: 0 }}><b>19,200&nbsp;seats · 385&nbsp;GB</b>about 20 MB each, held by token holders</p>
      </div>
      <div className={s.axis}><span>expert 0</span><span>expert 255</span></div>
      <div className={s.gridWrap}>
        <SeatGrid label="A grid of 19,200 seats, 75 expert layers by 256 experts, with 8 lit in each layer for one token." />
        <span className={s.pin} style={{ left: `${((PIN.expert + 0.5) / 256) * 100}%`, top: `${((PIN.layer - 3 + 0.5) / 75) * 100}%` }}>
          <span className={s.pinLabel}>seat {pinSeat.toLocaleString('en-US')}<span>layer {PIN.layer}, expert {PIN.expert} · 20 MB</span></span>
        </span>
      </div>
      <div className={s.axisSide}><span>layer 3</span><span>layer 77</span></div>
    </Fig>
  );
}

const EXPERTS = [7, 31, 58, 102, 140, 177, 203, 241];
const SEATS = EXPERTS.map((e) => (PIN.layer - 3) * 256 + e);

function Packets({ path, i }: { path: string; i: number }) {
  return (
    <>
      {[0, 0.07, 0.14].map((d) => (
        <g key={`o${d}`}>
          <circle r="3.2" className={s.out} opacity="0">
            <animateMotion dur="3s" repeatCount="indefinite" begin={`${i * 0.05 + d}s`} path={path} keyPoints="0;1;1" keyTimes="0;0.4;1" calcMode="linear" />
            <animate attributeName="opacity" dur="3s" repeatCount="indefinite" begin={`${i * 0.05 + d}s`} values="1;1;0;0" keyTimes="0;0.4;0.41;1" />
          </circle>
          <circle r="3.2" className={s.back} opacity="0">
            <animateMotion dur="3s" repeatCount="indefinite" begin={`${i * 0.05 + d}s`} path={path} keyPoints="1;1;0;0" keyTimes="0;0.5;0.88;1" calcMode="linear" />
            <animate attributeName="opacity" dur="3s" repeatCount="indefinite" begin={`${i * 0.05 + d}s`} values="0;0;1;1;0;0" keyTimes="0;0.5;0.51;0.88;0.89;1" />
          </circle>
        </g>
      ))}
    </>
  );
}

function Token() {
  const desk = SEATS.map((seat, i) => {
    const y = 20 + i * 44;
    return { seat, e: EXPERTS[i], y, path: `M262,196 C450,196 450,${y + 17} 638,${y + 17}` };
  });
  const phone = SEATS.map((seat, i) => {
    const x = 14 + i * 42;
    return { seat, e: EXPERTS[i], x, path: `M180,150 C180,232 ${x + 19},232 ${x + 19},304` };
  });
  return (
    <Fig n={2} title="One token, one expert layer" note={<>Sizes at fp16 for GLM-5.2&rsquo;s 6,144-number hidden vector. The floor repeats this at each of the 75 expert layers, for every token. Seat numbers here are an example from layer 21.</>}>
      <svg className={`${s.svg} ${s.svgDesk}`} viewBox="0 0 880 380" role="img" aria-label="The floor sends a 12 KB hidden vector to 8 seats and gets 8 answers of 12 KB back, then adds them in seat order and moves to the next layer.">
        <circle cx="26" cy="28" r="4" className={s.out} /><text x="38" y="32" className={s.t2}>hidden vector out · 12 KB</text>
        <circle cx="26" cy="52" r="4" className={s.back} /><text x="38" y="56" className={s.t2}>answer back · 12 KB</text>
        {desk.map((d) => <path key={d.seat} d={d.path} className={s.wire} />)}
        <rect x="20" y="122" width="242" height="148" rx="12" className={s.box} />
        <text x="40" y="154" className={s.t1}>Your floor</text>
        <text x="40" y="180" className={s.t2}>runs the gate: 8 of 256 experts</text>
        <text x="40" y="200" className={s.t2}>keeps the words and the cache</text>
        <text x="40" y="248" className={s.tm}>layer 21 of 75</text>
        <path d="M140,270 L140,318" className={s.wire} style={{ stroke: 'rgba(206,224,255,0.4)' }} />
        <path d="M134,312 L140,320 L146,312" fill="none" stroke="rgba(206,224,255,0.4)" />
        <text x="156" y="314" className={s.tm}>Σ in seat order → layer 22</text>
        <text x="156" y="338" className={s.t2}>× 75 layers, every token</text>
        {desk.map((d) => (
          <g key={`s${d.seat}`}>
            <rect x="638" y={d.y} width="222" height="34" rx="8" className={s.seatBox} />
            <text x="654" y={d.y + 22} className={s.tm}>seat {d.seat.toLocaleString('en-US')}</text>
            <text x="846" y={d.y + 22} textAnchor="end" className={s.t2}>expert {d.e}</text>
          </g>
        ))}
        {desk.map((d, i) => <Packets key={`p${d.seat}`} path={d.path} i={i} />)}
      </svg>
      <svg className={`${s.svg} ${s.svgPhone}`} viewBox="0 0 360 400" role="img" aria-label="The floor sends a 12 KB hidden vector to 8 seats and gets 8 answers of 12 KB back.">
        {phone.map((d) => <path key={d.seat} d={d.path} className={s.wire} />)}
        <rect x="14" y="14" width="332" height="136" rx="12" className={s.box} />
        <text x="32" y="46" className={s.t1}>Your floor</text>
        <text x="32" y="70" className={s.t2}>runs the gate: 8 of 256 experts</text>
        <text x="32" y="90" className={s.t2}>keeps the words and the cache</text>
        <text x="32" y="128" className={s.tm}>Σ in seat order → layer 22</text>
        {phone.map((d) => (
          <g key={`s${d.seat}`}>
            <rect x={d.x} y="304" width="38" height="30" rx="6" className={s.seatBox} />
            <text x={d.x + 19} y="324" textAnchor="middle" className={s.tm} style={{ fontSize: 11 }}>{d.e}</text>
          </g>
        ))}
        <text x="14" y="358" className={s.t2}>8 experts in layer 21, on holders&rsquo; machines</text>
        <circle cx="20" cy="382" r="4" className={s.out} /><text x="30" y="386" className={s.t2}>12 KB out</text>
        <circle cx="120" cy="382" r="4" className={s.back} /><text x="130" y="386" className={s.t2}>12 KB back</text>
        {phone.map((d, i) => <Packets key={`p${d.seat}`} path={d.path} i={i} />)}
      </svg>
      <Stats items={[[<>12 KB</>, 'out to each called seat, and 12 KB back'], [<>192 KB</>, 'a layer at most: 8 seats, both ways'], [<>14 MB</>, 'a token at most, across 75 layers']]} />
    </Fig>
  );
}

const SPEED = [
  { label: 'One 25 GB laptop alone, streaming experts from disk', src: 'Colibri README: 10 to 20 s a token', lo: 3, hi: 6, cls: 'fillDim', val: '3 to 6' },
  { label: 'The same laptop as a floor, 50 ms a round trip', src: 'calculated: 75 round trips and the floor’s 0.44 s', lo: 14, hi: 14, cls: 'fillMid', val: '14' },
  { label: 'The same laptop as a floor, 20 ms a round trip', src: 'calculated: 75 round trips and the floor’s 0.44 s', lo: 31, hi: 31, cls: 'fillHot', val: '31' },
];

function Speed() {
  const max = 31;
  return (
    <Fig n={3} title="Tokens a minute on one 25 GB laptop" note={<>Calculated from published figures and round-trip time; GLM-5.2 network numbers are published once the first seats are live. Measured today on the live chamber (OLMoE 7B, six machines): about 11 tokens a second.</>}>
      <div className={s.bars} data-bars="">
        {SPEED.map((r) => (
          <div key={r.label} className={s.barRow}>
            <div className={s.barLabel}>{r.label}<span>{r.src}</span></div>
            <div className={s.barVal}>{r.val}</div>
            <div className={s.track}>
              {r.hi > r.lo && <span className={`${s.fill} ${s.fillRange}`} style={{ width: `${(r.hi / max) * 100}%` }} data-fill="" />}
              <span className={`${s.fill} ${s[r.cls as 'fillDim']}`} style={{ width: `${(r.lo / max) * 100}%` }} data-fill="" />
            </div>
          </div>
        ))}
      </div>
      <p className={s.callout}>Up to <em><Roll value={10} delay={300} />×</em> the tokens of the laptop alone, with no 429 GB download.</p>
    </Fig>
  );
}

function Holders() {
  const rates = [
    { label: 'Any amount', v: 100, val: 'full price', cls: 'fillDim' },
    { label: '0.1% of supply', v: 80, val: '20% off', cls: 'fillMid' },
    { label: '1% of supply', v: 65, val: '35% off', cls: 'fillHot' },
  ];
  return (
    <Fig n={4} title="What holding does" note="Seat unit, front-bench minimum and holder rates are set in the program's config account and readable on chain.">
      <div className={s.cols}>
        <div>
          <p className={s.sub}>What a holder pays to ask</p>
          <div className={s.bars} data-bars="">
            {rates.map((r) => (
              <div key={r.label} className={s.barRow}>
                <div className={s.barLabel}>{r.label}</div>
                <div className={s.barVal} style={{ fontSize: 18 }}>{r.val}</div>
                <div className={s.track}><span className={`${s.fill} ${s[r.cls as 'fillDim']}`} style={{ width: `${r.v}%` }} data-fill="" /></div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <p className={s.sub}>Who sits on the front bench</p>
          <div className={s.strip} aria-hidden="true">
            {Array.from({ length: 100 }, (_, i) => <i key={i} className={i < 5 ? s.hot : undefined} style={i < 5 ? { background: ['#9a6bff', '#7d74ff', '#5b7cff', '#3f98f5', '#22b5ec'][i] } : undefined} />)}
          </div>
          <p className={s.note} style={{ marginTop: 12 }}>Each mark is 1% of the 19,200 seats. The busiest 5%, <b>960 seats</b>, go only to wallets holding 0.1% of supply or more.</p>
          <Stats items={[[<>1,000</>, 'tokens behind every seat you claim'], [<>800</>, 'seats in 16 GB of free memory']]} />
        </div>
      </div>
    </Fig>
  );
}

const SEG = [
  { name: 'Domain', n: 16, color: '#b59dff', bg: 'rgba(154,107,255,0.16)' },
  { name: 'Tab', n: 32, color: '#9fb2ff', bg: 'rgba(91,124,255,0.16)' },
  { name: 'Node', n: 32, color: '#7fd6f5', bg: 'rgba(34,181,236,0.14)' },
  { name: 'Total owed', n: 8, color: '#f6c77f', bg: 'rgba(242,180,90,0.16)' },
  { name: 'Usage hash', n: 32, color: '#7ff0c4', bg: 'rgba(63,224,164,0.14)' },
];

function Asleep() {
  return (
    <Fig n={5} title="How many can be asleep" note={<>One layer of GLM-5.2, 256 seats. The arithmetic takes machines to go off at random; if everybody on a seat closes up at the same midnight, it needs more of them. The words come from OLMoE, the model behind our live chamber, asked for 901 next words with 0, 5, 10, 25, 50 and 75% of its seats empty, and a straight line in between. We haven&rsquo;t measured GLM-5.2 this way yet.</>}>
      <Awake />
    </Fig>
  );
}

function Tally() {
  const T = rehearsal.sampleTally;
  const bytes = T.message.match(/../g) ?? [];
  let o = 0;
  const seg = SEG.map((g) => ({ ...g, from: (o += g.n) - g.n }));
  const segOf = (i: number) => seg.find((g) => i >= g.from && i < g.from + g.n)!;
  const short = (x: string, n = 6) => `${x.slice(0, n)}…${x.slice(-n)}`;
  const values = ['quorum/voucher/1', short(T.tab), `${short(T.nodeAddress)} (${T.node})`, `${Number(T.cumulative).toLocaleString('en-US')} units`, short(T.usageHash, 8)];
  return (
    <Fig n={6} title="A tally, byte by byte" note={<>The last tally the rehearsal&rsquo;s session key signed for {T.node}: these 120 bytes and a 64-byte signature are all a seat needs to get paid. The program checked this signature on chain when {T.node} redeemed.</>}>
      <div className={s.bytes} aria-label="120 bytes in hexadecimal, coloured by field">
        {bytes.map((b, i) => {
          const g = segOf(i);
          return <span key={i} style={{ ['--seg' as string]: g.color, ['--seg-bg' as string]: g.bg }}>{b}</span>;
        })}
      </div>
      <div className={s.legend}>
        {seg.map((g, i) => (
          <div key={g.name} style={{ ['--seg' as string]: g.color }}>
            <b>{g.name}</b>{g.n} bytes<code>{values[i]}</code>
          </div>
        ))}
      </div>
      <ol className={s.flow} data-kids="">
        <li><b>Open a tab</b>A USDC deposit. The wallet signs once.</li>
        <li><b>Ask</b>The session key signs a tally for each seat it uses.</li>
        <li><b>Keep the best</b>A seat keeps the highest tally from each tab.</li>
        <li><b>Redeem</b>The program checks the signature and the seat&rsquo;s holding.</li>
        <li><b>Paid</b>USDC goes straight to the node wallet. The program keeps nothing.</li>
      </ol>
    </Fig>
  );
}

function Order() {
  return (
    <Fig n={7} title="Add it in any order" note={<>One neuron of a real expert: the 6,144 published gate weights of the first neuron in GLM-5.2&rsquo;s seat 0, each times one number of a made-up input. This page adds them up itself. A seat turns the whole number back into a fraction once, at the end, with two scales every machine shares. The packing to four bits is what costs a little accuracy, and it costs every machine the same.</>}>
      <AnyOrder />
    </Fig>
  );
}

function Honest() {
  const leaves = ['0', '1', '2', '3', '4', '…', '19,198', '19,199'];
  return (
    <Fig n={8} title="Checked, not trusted">
      <div className={s.cols}>
        <div>
          <p className={s.sub}>Every expert hashes to one root</p>
          <svg className={s.svg} viewBox="0 0 400 210" role="img" aria-label="A Merkle tree: 19,200 expert weight blobs hash up to one weights root stored when the model is listed.">
            {leaves.map((_, i) => <path key={`l${i}`} d={`M${25 + i * 50},166 L${50 + Math.floor(i / 2) * 100},126`} className={s.wire} />)}
            {[0, 1, 2, 3].map((i) => <path key={`m${i}`} d={`M${50 + i * 100},106 L${100 + Math.floor(i / 2) * 200},66`} className={s.wire} />)}
            {[0, 1].map((i) => <path key={`r${i}`} d={`M${100 + i * 200},46 L200,26`} className={s.wire} />)}
            <rect x="130" y="6" width="140" height="28" rx="7" className={s.box} style={{ stroke: 'rgba(63,224,164,0.6)' }} />
            <text x="200" y="25" textAnchor="middle" className={s.tm} style={{ fill: 'var(--text)' }}>weights root</text>
            {[0, 1].map((i) => <rect key={`n2${i}`} x={76 + i * 200} y="46" width="48" height="20" rx="5" className={s.box} />)}
            {[0, 1, 2, 3].map((i) => <rect key={`n3${i}`} x={30 + i * 100} y="106" width="40" height="20" rx="5" className={s.box} />)}
            {leaves.map((l, i) => (
              <g key={`lf${i}`}>
                <rect x={5 + i * 50} y="166" width="40" height="22" rx="5" className={s.seatBox} />
                <text x={25 + i * 50} y="181" textAnchor="middle" className={s.tm} style={{ fontSize: l.length > 3 ? 9 : 11 }}>{l}</text>
              </g>
            ))}
            <text x="200" y="206" textAnchor="middle" className={s.t2}>one leaf per seat, in seat order</text>
          </svg>
          <p className={s.note}>Fixed when the model is listed. Anyone can fetch one expert&rsquo;s 20 MB and check it against the root. The live chamber&rsquo;s 1,024 OLMoE experts hash to:</p>
          <p className={s.root}>{reference.weightsRoot}</p>
        </div>
        <LiveAudit />
      </div>
    </Fig>
  );
}

function Program() {
  const accts = [
    { name: 'Config', seeds: 'config', per: 'one', fields: ['admin, USDC mint, the token (set once)', 'seat unit, front-bench minimum', 'price, holder rate tiers'] },
    { name: 'Model', seeds: 'model, id', per: 'per model', fields: ['shape and weights root, fixed', 'front-bench bitmap', 'node and seat counts'] },
    { name: 'Node', seeds: 'node, model, wallet', per: 'per machine', fields: ['endpoint and region', 'seat bitmap', 'totals paid'] },
    { name: 'Tab', seeds: 'tab, payer, id', per: 'per user', fields: ['session key', 'USDC deposit, paid so far', 'close time'] },
    { name: 'Slip', seeds: 'slip, tab, node, key', per: 'per tab and node', fields: ['paid to this node under this key', 'old keys never pay twice'] },
    { name: 'Node wallet', seeds: 'the holder’s own token account', per: 'paid', fields: ['USDC lands here on redeem', 'only if the wallet still holds its seats'], money: true },
  ];
  return (
    <Fig n={9} title="The program’s accounts" note="Anchor 1.2, built for SBPF v3. The admin can tune bounded parameters; it cannot pay a deposit to anyone.">
      <div className={s.accts} data-kids="">
        {accts.map((a) => (
          <div key={a.name} className={`${s.acct} ${a.money ? s.acctMoney : ''}`}>
            <span className={s.per}>{a.per}</span>
            <h5>{a.name}</h5>
            <span className={s.seeds}>{a.seeds}</span>
            <ul>{a.fields.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        ))}
      </div>
    </Fig>
  );
}

export const figures: Record<string, () => ReactNode> = {
  cut: Cut,
  token: Token,
  speed: Speed,
  holders: Holders,
  asleep: Asleep,
  tally: Tally,
  order: Order,
  honest: Honest,
  program: Program,
};
