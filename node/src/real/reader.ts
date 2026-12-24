// A book for the quiet hours. Holders are paid to check the demo's answers, and when nobody asks anything there is nothing to
// check, so the demo reads on in a book and its calls go to them like any other. It reads as much as the day's money lasts,
// only while somebody is there to answer, and puts the book down the moment a person asks something.
import type { SecondLook } from './second.ts';

/** Words read before looking up to see whether anybody is waiting. */
export const STEP = 16;
/** Steps in one sitting, so that what it costs is counted often. */
const STEPS = 8;
/** Read to find out whether a machine that went quiet is back. */
const KNOCK = 8;
const DAY = 86_400_000;

export type ReaderOptions = {
  title: string;
  /** The whole book, as the model reads it. */
  tokens: number[];
  say: (tokens: number[]) => string;
  /** Reads these after the ones before. `first` starts on a clean memory. */
  read: (tokens: number[], first: boolean) => Promise<unknown>;
  /** True while a person is being answered or waiting to be. */
  busy: () => boolean;
  look: () => SecondLook | null;
  /** Calls a token makes, over all seats. */
  perToken: number;
  seats: number;
  /** Positions kept in mind before starting on a clean memory. */
  memory?: number;
  now?: () => number;
};

export class Reader {
  /** Tokens read so far. */
  at = 0;
  /** True while a holder is there and the book is being read for them. */
  on = false;
  private kept = 0;
  private since: number;
  private purse: number;
  private turning = false;

  constructor(private readonly o: ReaderOptions) {
    this.since = this.now();
    this.purse = -1;
  }

  private now = () => (this.o.now ?? Date.now)();

  /** Reads a little if there is somebody to pay, something to pay with and nobody waiting. Returns the tokens read. */
  async turn(): Promise<number> {
    const { o } = this, look = o.look();
    if (this.turning || !look) return 0;
    const now = this.now(), day = Number(look.o.dailyMicro) * 0.9, most = Math.min(day, 20_000);
    // Nine tenths of the day's money, spread over the day, and never more than two cents saved up. The rest is for people's questions.
    this.purse = this.purse < 0 ? most : Math.min(most, this.purse + ((now - this.since) * day) / DAY);
    this.since = now;
    const { here, back } = look.reach();
    if (look.spent || (!here && !back)) { this.on = false; return 0; }
    if (o.busy()) return 0;
    const price = look.price, can = here ? Math.floor(this.purse / (o.perToken * (here / o.seats) * price)) : KNOCK;
    if (here && can < STEP / 2) return 0;
    this.turning = true;
    let read = 0;
    const before = look.asked;
    try {
      for (let k = 0; k < STEPS && read < can && !o.busy(); k++) {
        const first = this.at === 0 || this.kept + STEP > (o.memory ?? 512), part = o.tokens.slice(this.at, this.at + Math.min(STEP, can - read));
        await o.read(part, first);
        this.kept = (first ? 0 : this.kept) + part.length;
        this.at = (this.at + part.length) % o.tokens.length;
        read += part.length;
        this.on ||= look.asked > before;
      }
      await look.done();
    } finally {
      this.purse -= (look.asked - before) * price;
      this.on = look.reach().here > 0;
      this.turning = false;
    }
    return read;
  }

  /** Where it is, and the sentence it is in. */
  view() {
    const { o } = this, from = Math.max(0, this.at - 60), some = o.say(o.tokens.slice(from, this.at)).replace(/\s+/g, ' ').trim();
    const cut = [...some.slice(0, -12).matchAll(/[.!?]["”’']?\s+/g)].at(-1), line = cut ? some.slice(cut.index + cut[0].length) : from ? some.slice(some.indexOf(' ') + 1) : some;
    return { title: o.title, at: this.at / o.tokens.length, on: this.on, line: line.length > 180 ? `…${line.slice(line.indexOf(' ', line.length - 180))}` : line };
  }
}
