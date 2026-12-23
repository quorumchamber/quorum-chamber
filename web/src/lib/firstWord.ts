import newer from '@/data/first-word-5.4.json';
import run from '@/data/first-word.json';
import answer from '@/data/qwen-answer.json';

const LAYERS = 75, TOP = 8;
export { run };

type Word = { word: string; chance: number };
/**
 * What one model was asked and said, and how its seats are laid out: `layers` of `per` seats, the first of them `first`.
 * `stops` is the layer each step was in, for a model that comes back to some of them. `next` is the word it was asked for,
 * with seats and without; a model that wrote a whole answer has its question instead.
 */
export type SaidWord = {
  words: string[]; calls: number; distinct: number; picks: string; layers: number; per: number; first: number;
  stops?: number[]; next?: { seats: Word; original: Word }; question?: string;
};
const glm = ({ words, calls, distinct, picks, seats, original }: Omit<typeof run, 'draft'>): SaidWord => ({ words, calls, distinct, picks, layers: LAYERS, per: 256, first: 3, next: { seats, original } });
export const SAID = {
  'GLM-5.4': { ...glm(newer), stops: newer.stops }, 'GLM-5.2': glm(run), 'Qwen3 30B': { ...answer, layers: 48, per: 128, first: 0 },
} satisfies Record<string, SaidWord>;
export type SaidModel = keyof typeof SAID;

/** Seat numbers within their layer, as measured: word after word, layer after layer, eight a layer. */
export const calledSeats = (of: Pick<SaidWord, 'picks'> = run) => Uint8Array.from(atob(of.picks), (c) => c.charCodeAt(0));

/** The eight seats each layer called for the last word of the sentence, the one the answer came from. Null until the run is in. */
export function lastWordRoute(): number[][] | null {
  if (run.draft) return null;
  const all = calledSeats(), from = (run.words.length - 1) * LAYERS * TOP;
  return Array.from({ length: LAYERS }, (_, l) => [...all.subarray(from + l * TOP, from + (l + 1) * TOP)]);
}
