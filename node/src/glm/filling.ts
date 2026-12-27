// GLM-5.2 filling in a form. Which bytes may come next is the form's business (src/form.ts); this is what it means for a
// model whose every pass waits for seats 75 times. What the form alone decides, a field's name, its quotes, the comma after
// it, goes through together with the word before it, and so does the rest of a field that is being copied out of the text.
// How the form stands is kept for every token of the answer: when a machine is caught, the answer goes back to an earlier
// one, and the form with it.
import type { Ahead } from '../ahead.ts';
import type { Pen } from '../form.ts';

/** Tokens of a form that go through in one pass at most, and as many guesses. */
export const GIVEN = 31;

/** `given`: the form said so, and the model wasn't asked. */
export type Drawn = { next: number; chance: number; given?: true };
type Stand = { pen: Pen; /** Whether the form has begun. */ on: boolean; given: number };

/** The likeliest token that fits, the lower number of two alike. */
function likeliest(logits: Float64Array, fits: (id: number) => boolean): number {
  let best = -1;
  for (let i = 0; i < logits.length; i++) if ((best < 0 || logits[i] > logits[best]) && fits(i)) best = i;
  if (best < 0) throw new Error('no token fits here');
  return best;
}
/** How likely the model was to say this token of all it could have said. */
function share(logits: Float64Array, id: number): number {
  let top = -Infinity, sum = 0;
  for (const v of logits) if (v > top) top = v;
  for (const v of logits) sum += Math.exp(v - top);
  return Math.exp(logits[id] - top) / sum;
}

export class Filling {
  /** How the form stands after so many tokens of the answer. */
  private readonly at: Stand[];
  private last = 0;
  /** What goes along with the next word, and which of it the model is asked about. */
  private plan: { id: number; asked: boolean }[] = [];

  /**
   * An answer of `n` tokens at most, which ends with `stop`. `after`: the token that ends the model's thinking, which is
   * left alone, and how many tokens that may take before it is ended for it.
   */
  constructor(pen: Pen, private readonly n: number, private readonly stops: readonly number[], private readonly after?: { token: number; by: number }) {
    this.at = [{ pen, on: !after, given: 0 }];
  }

  /** Tokens the form gave so far, and whether it was closed because the answer had no more room. */
  get given() { return this.at[this.last].given; }
  get cut() { return this.at[this.last].pen.cut; }

  /** What goes through with the last of `said`: what the form has next, then what the model will probably say. */
  guess(said: number[], left: number, ahead: Ahead | undefined, before: number[]): number[] {
    const { pen, on } = this.at[said.length], ids: Filling['plan'] = [];
    if (!on) this.plan = (ahead?.guess([...before, ...said], left) ?? []).map((id) => ({ id, asked: true }));
    else {
      const p = pen.copy();
      for (let id; ids.length < Math.min(left, GIVEN) && !p.full && (id = p.next(this.n - said.length - ids.length)) !== undefined;) ids.push({ id, asked: false });
      this.plan = ahead?.most && left > ids.length ? [...ids, ...p.guess(Math.min(left - ids.length, GIVEN))] : ids;
    }
    return this.plan.map((p) => p.id);
  }

  /** Whether the model has to be asked what comes after the token at this place of the pass. */
  asked(k: number) { return this.plan[k]?.asked !== false; }


  /** The next pass takes one word, or a question. */
  alone() { this.plan = []; }

  /** Of what went along, how much was a guess, and how much of that was right. */
  tally(right: number): [number, number] {
    const given = this.plan.findIndex((p) => p.asked), sure = given < 0 ? this.plan.length : given;
    return [this.plan.length - sure, Math.max(0, right - sure)];
  }

  /** What is left of the form after so many tokens, the last of them this one, when all of it is given, with the end of the answer. Nothing when the model has more to say, or has ended it. */
  rest(said: number, last: number): Drawn[] {
    const { pen, on } = this.at[said], p = pen.copy(), ids: number[] = [];
    if (!on || this.stops.includes(last)) return [];
    for (let id; !p.full; ids.push(id)) if (ids.length === GIVEN || (id = p.next(this.n - said - ids.length)) === undefined) return [];
    return [...ids, this.stops[0]].map((_, k) => this.draw(said + k, undefined));
  }

  /** The token after `said` of them. `logits`: how much the model wants each, where it was asked. */
  draw(said: number, logits: Float64Array | undefined): Drawn {
    const was = this.at[said], pen = was.pen.copy(), give = (next: number, on = true): Drawn => { this.at[(this.last = said + 1)] = { pen, on, given: was.given + 1 }; return { next, chance: 1, given: true }; };
    const say = (next: number, chance: number, on: boolean): Drawn => { this.at[(this.last = said + 1)] = { pen, on, given: was.given }; return { next, chance }; };
    if (!was.on) {
      const { token, by } = this.after!;
      if (said >= by) return give(token);
      if (!logits) throw new Error('the model was not asked here');
      // It may not end its answer before there is one.
      const best = likeliest(logits, (id) => !this.stops.includes(id));
      return say(best, share(logits, best), best === token);
    }
    if (pen.full) { this.at[(this.last = said + 1)] = { ...was, pen }; return { next: this.stops[0], chance: 1, given: true }; }
    const next = pen.next(this.n - said);
    if (next !== undefined) return give(next);
    if (!logits) throw new Error('the model was not asked here');
    const best = likeliest(logits, pen.fits);
    return say(pen.take(best), share(logits, best), true);
  }
}
