'use client';

import { brand } from '@/lib/brand';
import { useDownloads } from '@/lib/npm';
import { CopyLine } from './CopyLine';
import { Roll } from './Roll';
import s from './Downloads.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const date = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const COMMAND = brand.npxLive ? `npx ${brand.npm}` : `npm install -g ${brand.npm}`;

/** One line for the top of the page. */
export function DownloadsLine({ className = '' }: { className?: string }) {
  const { total } = useDownloads();
  return (
    <a href={brand.npmUrl} target="_blank" rel="noopener noreferrer" className={`contract ${s.line} ${className}`}>
      <span className="contract-k">npm</span>
      <span className={s.count}><b className="num"><Roll live now value={n(total)} /></b> downloads</span>
    </a>
  );
}

/** The count, day by day, and the command that adds one. */
export function Downloads() {
  const { days, total } = useDownloads();
  const top = Math.max(...days.map(([, v]) => v)), [last, latest] = days[days.length - 1];
  return (
    <div className={`panel ${s.box}`}>
      <div className={s.top}>
        <div className={s.sum}>
          <h3>Node downloads on npm</h3>
          <p className={`num ${s.big}`}><Roll live value={n(total)} /></p>
          <p className={s.last}><b className="num">{n(latest)}</b> on {date(last)}</p>
        </div>
        <div className={s.chart} role="img" aria-label={`Downloads a day from ${date(days[0][0])} to ${date(last)}: ${days.map(([, v]) => v).join(', ')}`}>
          <div className={s.bars}>
            {days.map(([day, v]) => <i key={day} title={`${date(day)}: ${n(v)}`} style={{ height: `${Math.max(2, (v / top) * 100)}%` }} />)}
          </div>
          <p className={s.ends}><span>{date(days[0][0])}</span><span>{date(last)}</span></p>
        </div>
      </div>
      <p className={s.note}>Every recent version gets about 200, whether it was the latest for half a day or longer. So most of these are probably mirrors and scanners, not people.</p>
      <div className={s.cmd}>
        <CopyLine text={COMMAND} label={brand.npxLive ? 'Copy the command' : 'Copy the install command'} />
        {brand.npxLive && <p>Paste it into a terminal and press Enter. That computer takes a seat inside the live model, with no wallet.</p>}
      </div>
    </div>
  );
}
