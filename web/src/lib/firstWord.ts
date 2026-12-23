import newer from '@/data/first-word-5.4.json';
import run from '@/data/first-word.json';

const LAYERS = 75, TOP = 8;
export { run };

/** What one model was asked and said. `stops` is the layer each step was in, for a model that comes back to some of them. */
export type SaidWord = Omit<typeof run, 'draft'> & { stops?: number[] };
export const SAID: Record<'GLM-5.4' | 'GLM-5.2', SaidWord> = { 'GLM-5.4': newer, 'GLM-5.2': run };

/** Seat numbers within their layer, as measured: word after word, layer after layer, eight a layer. */
export const calledSeats = (of: SaidWord = run) => Uint8Array.from(atob(of.picks), (c) => c.charCodeAt(0));

/** The eight seats each layer called for the last word of the sentence, the one the answer came from. Null until the run is in. */
export function lastWordRoute(): number[][] | null {
  if (run.draft) return null;
  const all = calledSeats(), from = (run.words.length - 1) * LAYERS * TOP;
  return Array.from({ length: LAYERS }, (_, l) => [...all.subarray(from + l * TOP, from + (l + 1) * TOP)]);
}
