// GLM-5.2's own guesser. After its 78 layers the published model has one more, trained to say the word after next: it takes
// what the big model thought at a word and the word that came of it, and guesses the following one. Its own thought then
// takes the place of the big model's, so it can go on for a few words by itself.
//
// Between homes this is worth more than any faster chip. A trip through the big model asks the seats 75 times, one layer
// after another. One trip can check a row of guessed words as easily as it makes one, and every guess the big model agrees
// with is a word that needed no trip of its own. A wrong guess costs nothing but its calls: the words are the big model's.
//
// Follows the published implementations (deepseek_mtp in vLLM, deepseek_nextn in SGLang).
import { FloorLayer, GLM_FLOOR, asPublished, each, reading, rmsNorm, type FloorShape, type Mat, type Mats, type Reading, type Source } from './floor.ts';

/** An expert's answers to what several words show it, in their order. */
export type AskGuesser = (expert: number, shown: Float64Array[]) => Promise<ArrayLike<number>[]>;
/** A word to go on from: what was thought at the one before it, after the last norm, and the word's own vector. */
export type Step = { thought: Float64Array; word: Float64Array; kept: Reading };
/** The guesser at the floor's own machine, with whoever answers for its experts there. They are no seats: its guesses cost no trip. */
export type Home = { guesser: Pick<Guesser, 'room' | 'think'>; ask: AskGuesser };

export class Guesser {
  private constructor(readonly s: FloorShape, private readonly layer: FloorLayer, private readonly wordNorm: Float32Array, private readonly thoughtNorm: Float32Array, private readonly both: Mat, private readonly end: Float32Array) {}

  static async read(from: Source, s: FloorShape = GLM_FLOOR, mats: Mats = asPublished(from)): Promise<Guesser> {
    const at = (n: string) => `model.layers.${s.layers}.${n}.weight`;
    return new Guesser(s, ...await Promise.all([
      FloorLayer.read(from, s.layers, s, mats), from.vector(at('enorm'), s.hidden), from.vector(at('hnorm'), s.hidden), mats(at('eh_proj'), s.hidden, 2 * s.hidden), from.vector(at('shared_head.norm'), s.hidden),
    ]));
  }

  /** Room for what it keeps of a conversation: one layer's worth. */
  room(longest: number): Reading {
    return reading(this.s, longest, this.s.layers);
  }

  /** Its thought after each step, ready for the output head and for its next guess. Steps that share a memory are taken in order. */
  async think(steps: Step[], ask: AskGuesser): Promise<Float64Array[]> {
    const { eps, hidden } = this.s, sharing = new Map<Reading, number[]>(), looked: Float64Array[] = [];
    const xs = each(this.both, steps.map(({ word, thought }) => {
      const x = new Float64Array(2 * hidden);
      x.set(rmsNorm(word, this.wordNorm, eps)); x.set(rmsNorm(thought, this.thoughtNorm, eps), hidden);
      return x;
    }));
    steps.forEach(({ kept }, i) => sharing.set(kept, [...(sharing.get(kept) ?? []), i]));
    for (const [kept, at] of sharing) this.layer.attend(at.map((i) => xs[i]), kept).forEach((x, k) => { looked[at[k]] = x; });
    const told = this.layer.routes(looked), came = looked.map((x, i) => ({ x, ...told[i], answers: new Map<number, ArrayLike<number>>() })), own = this.layer.share(came.map((c) => c.shown));
    const callers = new Map<number, typeof came>();
    for (const c of came) for (const e of c.picks!.keys()) callers.set(e, [...(callers.get(e) ?? []), c]);
    await Promise.all([...callers].map(async ([e, by]) => (await ask(e, by.map((c) => c.shown))).forEach((y, i) => by[i].answers.set(e, y))));
    return came.map((c, i) => rmsNorm(this.layer.finish(c.x, c.shown, c.picks, c.answers, own[i]), this.end, eps));
  }
}
