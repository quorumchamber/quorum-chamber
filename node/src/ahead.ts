// Words tried before the model has said them. A word waits for its seats once a layer (75 times in GLM-5.2, 16 in the
// live demo's model), however many tokens go through in that pass. So when the conversation says something it has said before (a name, a line of code, a
// sentence being quoted), the words that followed last time go along in the same pass. The model then says what it would
// have said after each of them: those it agrees with are kept, and the first one it doesn't ends the guess. The answer is
// the one it would have written a word at a time. A wrong guess costs its seat calls, which are paid like any other.

/** Words tried in one pass at most, unless told otherwise. */
export const AHEAD = 8;

/** Tokens in a row that have to repeat before it is worth a guess. */
const LEAST = 3, LONGEST = 12;

/** What followed the longest and latest earlier copy of the last tokens, up to `most` of it. */
export function followed(tokens: ArrayLike<number>, most: number, least = LEAST): number[] {
  const end = tokens.length - 1;
  let from = -1, best = least - 1;
  for (let at = end - 1; at >= least - 1 && best < LONGEST; at--) {
    let n = 0;
    while (n < LONGEST && n <= at && tokens[at - n] === tokens[end - n]) n++;
    if (n > best) { best = n; from = at + 1; }
  }
  if (from < 0) return [];
  const out: number[] = [];
  // It may run into its own beginning, as a list or a refrain does.
  for (let i = from; out.length < most; i++) out.push(i < tokens.length ? tokens[i] : out[i - tokens.length]);
  return out;
}

/** Tries more words while its guesses hold, and fewer when they don't. After one that was no use at all it sits a few words out. */
export class Ahead {
  readonly tally = { passes: 0, tried: 0, right: 0 };
  private room: number;
  private rest = 0;
  private pause = 1;

  constructor(readonly most: number) {
    this.room = Math.min(4, most);
  }

  guess(tokens: ArrayLike<number>, left: number): number[] {
    if (this.rest > 0) { this.rest--; return []; }
    const n = Math.min(this.room, left);
    return n > 0 ? followed(tokens, n) : [];
  }

  learn(tried: number, right: number) {
    this.tally.passes++;
    if (!tried) return;
    this.tally.tried += tried; this.tally.right += right;
    this.room = right === tried ? Math.min(this.most, Math.max(this.room, 2 * tried)) : Math.max(1, right);
    if (right) this.pause = 1;
    else { this.rest = this.pause; this.pause = Math.min(16, 2 * this.pause); }
  }
}
