// Words tried before the model has said them. A word waits for its seats once a layer (75 times in GLM-5.2, 16 in the
// live demo's model), however many tokens go through in that pass. So when the conversation says something it has said before (a name, a line of code, a
// sentence being quoted), the words that followed last time go along in the same pass. The model then says what it would
// have said after each of them: those it agrees with are kept, and the first one it doesn't ends the guess. The answer is
// the one it would have written a word at a time. A wrong guess costs its seat calls, which are paid like any other.

/** Words tried in one pass at most, unless told otherwise. */
export const AHEAD = 8;

/** Tokens in a row that have to repeat before it is worth a guess. */
const LEAST = 3, LONGEST = 12;

/** A guess goes along when it is at least this likely to be right, with all the ones before it. */
export const WORTH = 0.3;

/** The longest and latest earlier copy of the last tokens: how many of them it has, and where the one after it is. */
function copy(tokens: ArrayLike<number>, least: number): { length: number; next: number } | null {
  const end = tokens.length - 1;
  let next = -1, length = least - 1;
  for (let at = end - 1; at >= least - 1 && length < LONGEST; at--) {
    let n = 0;
    while (n < LONGEST && n <= at && tokens[at - n] === tokens[end - n]) n++;
    if (n > length) { length = n; next = at + 1; }
  }
  return next < 0 ? null : { length, next };
}

/** What followed that copy, up to `most` of it. */
export function followed(tokens: ArrayLike<number>, most: number, least = LEAST): number[] {
  const from = copy(tokens, least)?.next, out: number[] = [];
  // It may run into its own beginning, as a list or a refrain does.
  if (from !== undefined) for (let i = from; out.length < most; i++) out.push(i < tokens.length ? tokens[i] : out[i - tokens.length]);
  return out;
}

const ORDERS = 5, MARK = 0x31484151;

/** A 48-bit print of the last `n` tokens, in two halves. devtools/ngram/build.py makes the same one. */
export function printOf(tokens: ArrayLike<number>, n: number): [number, number] {
  let a = 0x9e3779b1 ^ n, b = 0x85ebca77 ^ n;
  for (let k = 1; k <= n; k++) {
    const t = tokens[tokens.length - k];
    a = Math.imul(a ^ t, 0xcc9e2d51); a ^= a >>> 15;
    b = Math.imul(b ^ t, 0x1b873593); b ^= b >>> 13;
  }
  return [a & 0xffff, Math.imul(b ^ (b >>> 16), 0x85ebca6b) >>> 0];
}

/**
 * What usually comes next. For one to five tokens in a row, the token that followed them most often in an open collection
 * of chats, and how often a guess like it turned out right. It holds prints, tokens and chances, no text. It belongs to
 * one tokenizer.
 */
export class Usual {
  readonly size: number;
  private readonly from: Uint32Array;
  private readonly low: Uint32Array;
  private readonly token: Uint16Array;
  private readonly chance: Uint8Array;

  constructor(file: Uint8Array) {
    const b = file.slice().buffer, [mark, n] = new Uint32Array(b, 0, 2);
    if (mark !== MARK || b.byteLength !== 8 + 65_537 * 4 + n * 7) throw new Error('not a table of what usually comes next');
    this.size = n;
    this.from = new Uint32Array(b, 8, 65_537);
    this.low = new Uint32Array(b, 8 + 65_537 * 4, n);
    this.token = new Uint16Array(b, 8 + 65_537 * 4 + n * 4, n);
    this.chance = new Uint8Array(b, 8 + 65_537 * 4 + n * 6, n);
  }

  /** The guess of the most tokens in a row that it knows. */
  next(tokens: ArrayLike<number>): { token: number; chance: number } | null {
    for (let n = Math.min(ORDERS, tokens.length); n > 0; n--) {
      const [a, b] = printOf(tokens, n);
      let lo = this.from[a], hi = this.from[a + 1];
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.low[mid] < b) lo = mid + 1; else hi = mid; }
      if (lo < this.from[a + 1] && this.low[lo] === b) return { token: this.token[lo], chance: this.chance[lo] / 255 };
    }
    return null;
  }
}

/**
 * Tries more words while its guesses hold, and fewer when they don't. After one that was no use at all it sits a few words
 * out. Given a table of what usually comes next, it weighs that against what the conversation has said before, and goes on
 * for as long as the whole guess is likely enough to be worth its calls.
 */
export class Ahead {
  readonly tally = { passes: 0, tried: 0, right: 0 };
  private room: number;
  private rest = 0;
  private pause = 1;
  /** How far a copy from the conversation is believed, and whether the last guess began with one. */
  private trust = 1;
  private copied = false;

  constructor(readonly most: number, private readonly usual?: Usual) {
    this.room = Math.min(4, most);
  }

  guess(tokens: ArrayLike<number>, left: number): number[] {
    if (this.usual) return this.weigh(tokens, Math.min(this.most, left), this.usual);
    if (this.rest > 0) { this.rest--; return []; }
    const n = Math.min(this.room, left);
    return n > 0 ? followed(tokens, n) : [];
  }

  private weigh(tokens: ArrayLike<number>, most: number, usual: Usual) {
    const all = Array.from(tokens), out: number[] = [];
    this.copied = false;
    this.trust = Math.min(1, this.trust * 1.05);
    for (let chance = 1; out.length < most;) {
      const said = copy(all, LEAST), again = said && Math.min(0.9, 0.3 + 0.08 * said.length) * this.trust, often = usual.next(all);
      const copied = !!said && (!often || again! > often.chance);
      chance *= copied ? again! : often?.chance ?? 0;
      if (chance < WORTH) break;
      if (!out.length) this.copied = copied;
      const token = copied ? all[said.next] : often!.token;
      out.push(token); all.push(token);
    }
    return out;
  }

  learn(tried: number, right: number) {
    this.tally.passes++;
    if (!tried) return;
    this.tally.tried += tried; this.tally.right += right;
    if (this.copied) this.trust = right ? Math.min(1, 2 * this.trust) : this.trust / 2;
    this.room = right === tried ? Math.min(this.most, Math.max(this.room, 2 * tried)) : Math.max(1, right);
    if (right) this.pause = 1;
    else { this.rest = this.pause; this.pause = Math.min(16, 2 * this.pause); }
  }
}
