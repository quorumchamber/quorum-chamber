// How long a visitor's own line would need for a giant open model, and for one expert of it. Measured on the model's
// tokenizer, 20 MB from the place its files are in, so what is timed is the line the model would really come through.
import { GLM54_REPO, GLM_REPO } from './checkpoint.ts';

/** All the files its authors published, and what a browser reads to make one expert into a seat. Bytes. */
export const PUBLISHED = { 'GLM-5.2': 1_506_659_919_872, 'GLM-5.4': 1_507_971_760_132 } as const, ONE_EXPERT = 75_497_472;
export type Name = keyof typeof PUBLISHED;
export const probe = (model: Name) => `${model === 'GLM-5.4' ? GLM54_REPO : GLM_REPO}/tokenizer.json`;
/** A line needs a moment to get up to speed, and a slow one is let off after a while. */
const WARM_MS = 400, MOST_MS = 6_000;

export type Heard = { at: number; bytes: number };
/** Bytes a second, from when each piece came in. What comes in the first moments counts only if there is little else. */
export function rateOf(all: readonly Heard[]): number {
  if (all.length < 2) return 0;
  const end = all[all.length - 1], from = all.findLast((h) => h.at - all[0].at >= WARM_MS && end.at - h.at >= WARM_MS && h.at - all[0].at < 2 * WARM_MS) ?? all[0];
  return end.at > from.at ? ((end.bytes - from.bytes) / (end.at - from.at)) * 1000 : 0;
}

/** Reads the tokenizer and throws it away. `heard`: bytes a second so far. */
export async function timeLine(model: Name, heard: (rate: number, part: number) => void, signal: AbortSignal): Promise<number> {
  const stop = new AbortController(), off = () => stop.abort();
  signal.addEventListener('abort', off);
  try {
    const r = await fetch(probe(model), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
    if (!r.ok || !r.body) throw new Error(`the server said ${r.status}`);
    const whole = Number(r.headers.get('content-length')) || 20_217_442, reader = r.body.getReader(), got: Heard[] = [];
    let bytes = 0;
    for (let p = await reader.read(); !p.done; p = await reader.read()) {
      got.push({ at: performance.now(), bytes: (bytes += p.value.length) });
      const t = got[got.length - 1].at - got[0].at;
      heard(rateOf(got), Math.min(1, Math.max(bytes / whole, t / MOST_MS)));
      if (t > MOST_MS) break;
    }
    const rate = rateOf(got);
    if (!rate) throw new Error('nothing came');
    return rate;
  } finally { signal.removeEventListener('abort', off); stop.abort(); }
}

const some = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
/** 6.1 seconds, 4 minutes, 9 hours 12 minutes, 3 days 4 hours. */
export function lasts(sec: number): string {
  if (sec < 9.95) return `${sec.toFixed(1)} seconds`;
  if (sec < 90) return some(Math.round(sec), 'second');
  const min = Math.round(sec / 60);
  if (min < 60) return some(min, 'minute');
  if (min < 48 * 60) { const h = Math.floor(min / 60), m = min % 60; return h < 10 ? `${some(h, 'hour')}${m ? ` ${some(m, 'minute')}` : ''}` : some(Math.round(min / 60), 'hour'); }
  const hours = Math.round(sec / 3600), d = Math.floor(hours / 24);
  return d < 10 ? `${some(d, 'day')}${hours % 24 ? ` ${some(hours % 24, 'hour')}` : ''}` : some(Math.round(hours / 24), 'day');
}
/** How much of it is here, in the steps somebody can watch moving. */
export const partHere = (sec: number, all: number) => { const p = Math.min(1, sec / all) * 100; return p >= 1 ? `${p.toFixed(1)}%` : `${p.toFixed(4)}%`; };
