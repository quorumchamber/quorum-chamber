// Reads somebody's sentence one word ahead: what did the model expect before each word came? One pass over the sentence
// has the answer at every place at once. Where the model expected something else it goes on until its own word is whole.
import type { Tokenizer } from './tokenizer.ts';

/** Tokens a sentence may have, and how many more the model may take to finish a word it had in mind. */
export const MOST_READ = 64, LONGEST = 5;

/** One word of the sentence. `given` came first, with nothing before it to go on, and `mark` is only punctuation: neither is counted. */
export type Foreseen = { word: string; given?: true; mark?: true; seen: boolean; chance: number; said?: string; sure?: number };

export type Vocab = { text: string[]; low: string[]; letters: boolean[]; opens: boolean[] };

/** Every token as text: which ones have a letter or a digit in them, and which open a new word. */
export function vocabOf(tok: Pick<Tokenizer, 'decode'>, size: number): Vocab {
  const text = Array.from({ length: size }, (_, i) => tok.decode([i]));
  return { text, low: text.map((t) => t.toLowerCase()), letters: text.map((t) => /[\p{L}\p{N}\uFFFD]/u.test(t)), opens: text.map((t) => /^\s[\p{L}\p{N}]/u.test(t)) };
}

/** Where each word begins and ends, in tokens. */
export function wordsIn(ids: readonly number[], v: Vocab): [number, number][] {
  const at = ids.flatMap((id, k) => (k === 0 || /^\s/.test(v.text[id]) ? [k] : []));
  return at.map((from, i) => [from, at[i + 1] ?? ids.length]);
}

function look(l: Float64Array, id: number, v: Vocab, ok?: boolean[]) {
  let best = -1;
  for (let i = 0; i < l.length; i++) if ((!ok || ok[i]) && (best < 0 || l[i] > l[best])) best = i;
  let sum = 0, mine = 0;
  for (let i = 0; i < l.length; i++) {
    if (ok && !ok[i]) continue;
    const p = Math.exp(l[i] - l[best]);
    sum += p;
    if (v.low[i] === v.low[id]) mine += p;
  }
  return { best, sure: 1 / sum, chance: mine / sum };
}

/**
 * `after[k]` is what the model wanted before token k, and `branch(k)` a copy of its mind there that can read on.
 * A word counts as seen when every piece of it was the model's first choice, capitals aside. At the start of a word only
 * tokens that start one compete, so a comma it would have put there doesn't cost the writer or the model anything.
 */
export async function* foresee(o: { ids: readonly number[]; after: readonly Float64Array[]; vocab: Vocab; say: (ids: number[]) => string; branch: (k: number) => (token: number) => Promise<Float64Array> }): AsyncGenerator<Foreseen> {
  const { ids, after, vocab: v, say } = o;
  for (const [from, to] of wordsIn(ids, v)) {
    const word = say(ids.slice(from, to)).trim(), here = ids.slice(from, to);
    if (!from) { yield { word, given: true, seen: false, chance: 0 }; continue; }
    if (!here.some((id) => v.letters[id])) { yield { word, mark: true, seen: false, chance: 0 }; continue; }
    let chance = 1, sure = 1, miss: { k: number; best: number } | null = null;
    for (let k = from; k < to; k++) {
      if (!v.letters[ids[k]]) continue;
      const is = look(after[k], ids[k], v, k === from && v.opens[ids[k]] ? v.opens : undefined);
      chance *= is.chance;
      if (!miss) sure *= is.sure;
      if (!miss && v.low[is.best] !== v.low[ids[k]]) miss = { k, best: is.best };
    }
    if (!miss) { yield { word, seen: true, chance }; continue; }
    const { k, best } = miss, mine = ids.slice(from, k);
    if (k === from || (v.letters[best] && !/^\s/.test(v.text[best]))) {
      const read = o.branch(k);
      for (let t = best; mine.push(t), v.letters[t] && mine.length - (k - from) < LONGEST;) {
        t = look(await read(t), t, v).best;
        if (!v.letters[t] || /^\s/.test(v.text[t])) break;
      }
    }
    yield { word, seen: false, chance, said: say(mine).trim(), sure };
  }
}
