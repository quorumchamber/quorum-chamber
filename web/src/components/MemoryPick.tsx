'use client';

import { useEffect, useState } from 'react';
import { MEMORY } from '@/lib/fits';
import { step } from '@/lib/step';
import s from './MemoryPick.module.css';

const sizes: readonly number[] = MEMORY;

/** The memory a visitor picked, kept in the address so a link opens on the same answer: #16gb, or a page of its own where `page` names one. */
export function useMemory<T extends number | null>(first: T, page?: (gb: number | null) => string) {
  const [gb, setGb] = useState<number | T>(first);
  useEffect(() => {
    const read = () => { const v = Number(location.hash.replace(/^#(\d+)gb$/i, '$1')); if (sizes.includes(v)) setGb(v); };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  const choose = (v: number | T) => { setGb(v); history.replaceState(null, '', page ? page(v) : `#${v}gb`); };
  return [gb, choose] as const;
}

export function MemoryPick({ legend, gb, choose }: { legend: string; gb: number | null; choose: (v: number) => void }) {
  return (
    <fieldset className={s.pick}>
      <legend>{legend}</legend>
      <div>
        {MEMORY.map((v) => (
          <label key={v}><input type="radio" name="memory" value={v} checked={v === gb} onChange={() => { step('pick'); choose(v); }} /><span className="num">{v} GB</span></label>
        ))}
      </div>
    </fieldset>
  );
}
