// Conversations this machine has answered, kept in memory for a while. The next question of one goes on from there instead of
// being read from the top, and a program that sends the same instructions every time has them read once.
import type { Begun } from './live.ts';

type Talk = { begun: Begun; asked: number; until: NodeJS.Timeout };
/** Where a question can go on from: the first `count` tokens of `begun`. With `last`, nobody else needs that memory. */
export type GoOn = { begun: Begun; count: number; last: boolean };

/** Tokens it has to save over the intro. */
const WORTH = 8;
const drop = (b: Begun) => b.pasts.forEach((p) => p.past.close?.());

export class Kept {
  /** The oldest first. */
  private talks: Talk[] = [];

  /** `marks` are the tokens that open a message, which nobody can type. `flat` is what a conversation takes however short it is, in tokens' memory. */
  constructor(private readonly marks: Set<number>, private readonly forMs = 10 * 60_000, private readonly flat = 0) {}

  get size() { return this.talks.length; }
  /** Tokens there is memory taken for. */
  get room() { return this.talks.reduce((n, t) => n + t.begun.pasts[0].room + this.flat, 0); }

  /**
   * How much of these tokens a kept conversation has read. A message counts whole or not at all: otherwise anybody could find
   * out what somebody else had asked, a letter at a time. Its answer is the model's, and may be shared up to any word. A
   * model that keeps tables can only go on from where one still stands: the end, or a word before it.
   */
  private common({ begun: { tokens, pasts }, asked }: Talk, ids: number[]) {
    const most = Math.min(tokens.length, ids.length - 1);
    let n = 0;
    while (n < most && tokens[n] === ids[n]) n++;
    const tables = pasts.find((p) => p.tables)?.tables, stands = tables ? n = tables.start(n) : 0;
    if (n < asked) while (n > 0 && !this.marks.has(ids[n - 1])) n--;
    return tables && n < stands ? 0 : n;
  }

  /** Forgets the ones `go` picks, and gives them back. */
  private take(go: (t: Talk) => boolean): Begun[] {
    const gone = this.talks.filter(go);
    this.talks = this.talks.filter((t) => !gone.includes(t));
    gone.forEach((t) => clearTimeout(t.until)); // it would hold the memory until it rang
    return gone.map((t) => t.begun);
  }

  /** The kept conversation these tokens go on from, if one beats `known`. Leaves no more than `room` tokens' memory taken, the oldest going first. */
  from(ids: number[], known: number, room: number): GoOn | undefined {
    let found: Talk | undefined, count = known + WORTH - 1;
    for (const t of this.talks) { const n = this.common(t, ids); if (n > count) { count = n; found = t; } }
    for (const t of [...this.talks]) if (t !== found && this.room > room) this.take((x) => x === t).forEach(drop);
    if (!found) return undefined;
    const last = this.room > room;
    if (last) this.take((t) => t === found);
    return { begun: found.begun, count, last };
  }

  /** Keeps a conversation whose question was `asked` tokens long. The ones it goes on from, or asks again, are let go of. */
  put(begun: Begun, asked: number) {
    this.take((t) => t.asked <= begun.tokens.length && t.begun.tokens.slice(0, t.asked).every((id, i) => begun.tokens[i] === id)).forEach(drop);
    this.talks.push({ begun, asked, until: setTimeout(() => this.take((t) => t.begun === begun).forEach(drop), this.forMs).unref() });
  }

  clear() { this.take(() => true).forEach(drop); }
}
