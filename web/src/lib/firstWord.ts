import run from '@/data/first-word.json';

const LAYERS = 75, TOP = 8;
export { run };

/** Seat numbers within their layer, as measured: word after word, layer after layer, eight a layer. */
export const calledSeats = () => Uint8Array.from(atob(run.picks), (c) => c.charCodeAt(0));

/** The eight seats each layer called for the last word of the sentence, the one the answer came from. Null until the run is in. */
export function lastWordRoute(): number[][] | null {
  if (run.draft) return null;
  const all = calledSeats(), from = (run.words.length - 1) * LAYERS * TOP;
  return Array.from({ length: LAYERS }, (_, l) => [...all.subarray(from + l * TOP, from + (l + 1) * TOP)]);
}
