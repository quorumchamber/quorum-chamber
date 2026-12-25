import type { CSSProperties } from 'react';
import { GLM52, TOP, type Board } from '@/lib/six';
import { spectrumRgba } from '@/lib/spectrum';
import s from './SixCells.module.css';

const NONE: ReadonlySet<number> = new Set(), hue = (at: number) => spectrumRgba(Math.floor(at / TOP) / (GLM52.layers - 1));

/** All 600 as cells: a column is a layer, and the word goes from the first to the last. */
export function SixCells({ b, mine = NONE, now = null, part = 0, point, strip, sent = null }: { b: Board; mine?: ReadonlySet<number>; now?: number | null; part?: number; point?: (at: number | null) => void; /** The cell of whoever sent the link gets a frame. */ sent?: number | null; /** All 75 layers next to each other, without words. */ strip?: boolean }) {
  return (
    <div className={strip ? `${s.board} ${s.strip}` : s.board} role="img" aria-label={`${b.done} of the 600 experts have been answered for by visitors’ browsers.`} onPointerLeave={point && (() => point(null))}>
      {Array.from({ length: GLM52.layers }, (_, l) => (
        <div key={l} className={s.layer}>
          {Array.from({ length: TOP }, (_, k) => {
            const at = l * TOP + k, c = b.cells[at], own = mine.has(at);
            return (
              <i key={k} data-sent={at === sent || undefined} data-is={at === now ? 'now' : own ? 'mine' : c !== null ? 'in' : b.busy.has(at) ? 'busy' : undefined} onPointerEnter={point && (() => point(at))} onPointerDown={point && (() => point(at))}
                style={{ ['--hue']: hue(at), ...(at === now && { ['--part']: part }) } as CSSProperties}>{strip ? '' : c || ''}</i>
            );
          })}
          {!strip && <span>{GLM52.first + l}</span>}
        </div>
      ))}
    </div>
  );
}
