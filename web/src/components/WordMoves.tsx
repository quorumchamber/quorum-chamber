import type { CSSProperties, ReactNode } from 'react';
import { ASKED_BYTES, EXPERT_BYTES, type RunModel } from '@/lib/fits';
import { GLM } from '@/lib/glm';
import { Roll } from './Roll';
import s from './WordMoves.module.css';

/** What a good drive reads, in bytes a second. */
const DRIVE = 7e9;
/** Squares across the empty side, where the few megabytes are drawn. */
const ASIDE = 15;
const ROWS = 15, HUES = ['#9a6bff', '#5b7cff', '#22b5ec', '#3fe0a4'];
const gb = (bytes: number) => `${bytes ? (bytes / 1e9).toFixed(1) : 0} GB`;

/** One square an expert, dealt out down the columns. The first `mine` are on this computer already, the lit ones have to move. */
function Squares({ count, mine, rows, id, className }: { count: number; mine: number; rows: number; id: string; className: string }) {
  const across = Math.ceil(count / rows), last = count - (across - 1) * rows, full = Math.floor(mine / rows), part = mine % rows;
  return (
    <svg className={className} viewBox={`0 0 ${across} ${rows}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-one`} width="1" height="1" patternUnits="userSpaceOnUse"><rect width="0.84" height="0.84" rx="0.1" fill="#fff" /></pattern>
        <mask id={id}><rect width={across - 1} height={rows} fill={`url(#${id}-one)`} /><rect x={across - 1} width="1" height={last} fill={`url(#${id}-one)`} /></mask>
        <linearGradient id={`${id}-hue`} gradientUnits="userSpaceOnUse" x1="0" x2={across}>{HUES.map((c, i) => <stop key={c} offset={i / 3} stopColor={c} />)}</linearGradient>
      </defs>
      <g mask={`url(#${id})`}>
        <rect width={across} height={rows} fill={`url(#${id}-hue)`} />
        <rect width={full} height={rows} className={s.here} />
        <rect x={full} width="1" height={part} className={s.here} />
      </g>
    </svg>
  );
}

/** Squares of the same size, as full as everything that is sent for a word. */
function Sent({ share }: { share: number }) {
  return (
    <svg className={s.sent} viewBox={`0 0 ${ASIDE} 1`} aria-hidden="true">
      {Array.from({ length: Math.ceil(share - 0.02) }, (_, i) => { const h = 0.84 * Math.min(1, share - i); return <g key={i} transform={`translate(${i} 0)`}><rect width="0.84" height="0.84" rx="0.1" className={s.here} /><rect y={0.84 - h} width="0.84" height={h} rx="0.08" fill={HUES[3]} /></g>; })}
    </svg>
  );
}

const Side = ({ what, much, children }: { what: string; much: string; children: ReactNode }) => (
  <div className={s.side}><h3>{what}</h3><p className={`num ${s.much}`}><Roll value={much} live /></p><p>{children}</p></div>
);

/** What a word of the model has to move on a computer with this much memory, next to what it moves when the experts stay with the people who hold them. */
export function WordMoves({ model, memory, mine }: { model: RunModel; memory: number; mine: number }) {
  const { calls, name } = model, away = calls - mine, read = away * EXPERT_BYTES, sent = calls * ASKED_BYTES, share = sent / EXPERT_BYTES, trips = calls / GLM.topK;
  return (
    <section className={`panel ${s.box}`} aria-labelledby="moves">
      <h2 id="moves">What one word has to move</h2>
      <div className={s.sides} style={{ '--across': `${Math.ceil(calls / ROWS)}fr`, '--aside': `${ASIDE}fr` } as CSSProperties}>
        <Side what="Bring the experts to the question" much={gb(read)}>
          {away
            ? <>{name} makes {calls} calls to its experts for every word it writes. About {mine} of them would find theirs in your {memory}&nbsp;GB. For the other {away} an expert comes off your disk, and a drive that reads 7&nbsp;GB a second takes {(read / DRIVE).toFixed(1)} seconds over it.</>
            : <>{name} makes {calls} calls to its experts for every word it writes, and every expert is in your {memory}&nbsp;GB already. Nothing has to come off the disk.</>}
        </Side>
        <Squares count={calls} mine={mine} rows={ROWS} id="moves-wide" className={s.wide} />
        <Squares count={calls} mine={mine} rows={24} id="moves-tall" className={s.tall} />
        <Side what="Bring the question to the experts" much={`${Math.round(sent / 1e6)} MB`}>
          Each call sends an expert 12&nbsp;KB of numbers where it sits, and 12&nbsp;KB come back. All {calls} together are {share < 0.97 ? 'smaller than one expert' : 'the size of one expert'}.
        </Side>
        <Sent share={share} />
      </div>
      <p className={s.how}>Quorum does the second. Seats keep the experts, and only the question travels. It goes out {trips} times a word, one layer after another, so quick answers matter more than bandwidth.</p>
      <p className="note">Each square is an expert of {GLM.expertMB} MB, and both sides are drawn to the same scale. The lit ones have to move. These are averages, as if every expert were called equally often: a program that keeps the busiest ones in memory reads less.</p>
    </section>
  );
}
