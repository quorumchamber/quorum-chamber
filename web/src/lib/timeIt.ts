// Times this browser's cores on a made-up expert of GLM-5.2's size, for FastEnough and /fast/.
import { RIGHT } from './trial';
import { ask, hire, room } from './trialRun';

const RUN_MS = 2200;
/** `rate`: calls a second, all cores together. `same`: its answer was the bytes every computer should get. */
export type Timed = { rate: number; cores: number; same: boolean };

/** `crew` holds the workers, so that the page can let them go. Null when `live` stopped being true on the way. */
export async function timeIt(crew: Worker[], live: () => boolean, far: (done: number) => void): Promise<Timed | null> {
  const one = () => { const w = hire(); crew.push(w); return w; }, { cores, copies } = room(), first = one(), ready = await ask(first, { do: 'load', copies });
  if (ready.at !== 'ready' || !live()) return null;
  const rest = Array.from({ length: cores - 1 }, one);
  await Promise.all(rest.map((w) => ask(w, { do: 'load', copies, kernel: ready.kernel })));
  const ran = await Promise.all([first, ...rest].map((w, i) => ask(w, { do: 'run', ms: RUN_MS }, i ? undefined : (_, ms) => { if (live()) far(Math.min(1, ms / RUN_MS)); })));
  return live() ? { rate: ran.reduce((sum, r) => sum + (r.at === 'ran' ? (r.calls / r.ms) * 1000 : 0), 0), cores, same: ready.print === RIGHT } : null;
}
