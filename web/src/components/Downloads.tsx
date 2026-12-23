'use client';

import { useState } from 'react';
import { brand } from '@/lib/brand';
import { useDownloads } from '@/lib/npm';
import { Roll } from './Roll';
import s from './Downloads.module.css';

const n = (v: number) => v.toLocaleString('en-US');
const date = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const INSTALL = `npm install -g ${brand.npm}`;

/** One line for the top of the page. */
export function DownloadsLine({ className = '' }: { className?: string }) {
  const { total } = useDownloads();
  return (
    <a href={brand.npmUrl} target="_blank" rel="noopener noreferrer" className={`contract ${s.line} ${className}`}>
      <span className="contract-k">npm</span>
      <span className={s.count}><b className="num"><Roll live value={n(total)} /></b> downloads</span>
    </a>
  );
}

/** The count, day by day, and the command that adds one. */
export function Downloads() {
  const { days, total } = useDownloads(), [copied, setCopied] = useState(false);
  const top = Math.max(...days.map(([, v]) => v)), [last, latest] = days[days.length - 1];
  const copy = async () => {
    await navigator.clipboard.writeText(INSTALL).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {});
  };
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
      <div className={s.cmd}>
        <code>{INSTALL}</code>
        <button type="button" className="contract-b" onClick={() => void copy()} aria-label="Copy the install command">{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}
