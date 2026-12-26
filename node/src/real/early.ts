// Somebody puts a page in the box and then thinks of a question. The page is read meanwhile, so that by the time they press
// Ask there is little left to wait for. The answer is the same to the bit: a word depends only on what stands before it.
import { shared, type Session } from './moe.ts';

/** Who is told how far it is, and whether they are still there. */
type Reader<Part> = { say: (got: number, part?: Part) => void; gone: () => boolean };
type Mind<Part> = {
  s: Session; /** Which request it works for. A newer one, or the question itself, takes over from the one before. */ turn: number; going: Promise<void> | null; at: number;
  /** Everything it is to read, and the part of that which is being read now. More can be put at the end of both meanwhile. */
  ids: number[]; line: number[];
  now: Reader<Part>; /** It ends where it is. */ stop: boolean; /** The question is here, so it no longer makes way for others. */ asked: boolean;
};

export type EarlyOptions<Part> = {
  /** Something to start this text from: a conversation read before, or the intro. */
  start: (ids: number[]) => Session;
  /** The same with room for this many tokens and an answer. Left out, whatever `start` gave has to do. */
  fit?: (s: Session, tokens: number) => Session;
  /** Reads these tokens into it, part by part, until `enough` says so. What was under way still lands, and tokens put at the end meanwhile are read too. */
  read: (s: Session, tokens: number[], enough: () => boolean, landed: (part?: Part) => void) => Promise<unknown>;
  /** Others are waiting for answers, which come first. */
  busy: () => boolean;
  /** Askers read for at most, and how many of them at the same time. */
  most?: number;
  together?: number;
  ttlMs?: number;
};

export const EARLY_ID = /^[a-z0-9]{8,32}$/;

export class Early<Part = unknown> {
  private readonly minds = new Map<string, Mind<Part>>();
  constructor(private readonly o: EarlyOptions<Part>) {}

  /** Texts being read right now. */
  get going() { return [...this.minds.values()].filter((m) => m.going).length; }
  /** Tokens there has to be memory for. */
  get tokens() { return [...this.minds.values()].reduce((n, m) => n + Math.max(m.ids.length, m.s.tokens.length), 0); }

  private room(): boolean {
    const now = Date.now();
    for (const [id, m] of this.minds) if (!m.going && now - m.at > (this.o.ttlMs ?? 5 * 60_000)) this.minds.delete(id);
    if (this.minds.size < (this.o.most ?? 4)) return true;
    const idle = [...this.minds].filter(([, m]) => !m.going).sort((a, b) => a[1].at - b[1].at)[0];
    return !!idle && this.minds.delete(idle[0]);
  }

  private enough(m: Mind<Part>) { return m.stop || m.now.gone() || (!m.asked && this.o.busy()); }

  /** Whether `ids` only goes on from what is being read, so that nothing has to stop for it. */
  private goesOn(m: Mind<Part>, ids: readonly number[]) { return !!m.going && !m.stop && ids.length >= m.ids.length && ids.length <= m.s.room && shared(m.ids, ids) === m.ids.length; }

  private goOn(m: Mind<Part>, ids: number[], now: Reader<Part>) {
    m.line.push(...ids.slice(m.ids.length));
    m.ids = ids;
    m.now = now;
    now.say(m.s.tokens.length);
  }

  private async run(m: Mind<Part>) {
    while (m.s.tokens.length < m.ids.length && !this.enough(m)) {
      const had = m.s.tokens.length;
      m.line = m.ids.slice(had);
      await this.o.read(m.s, m.line, () => this.enough(m), (part) => m.now.say(m.s.tokens.length, part));
      if (m.s.tokens.length === had) return;
    }
  }

  /** Reads the start of what this asker is writing, and goes on from what it read for them before. True once all of it is read. */
  async read(id: string, ids: number[], say: (got: number, part?: Part) => void, gone: () => boolean = () => false): Promise<boolean> {
    let m = this.minds.get(id);
    const turn = m ? ++m.turn : 0;
    if (m && !gone() && this.goesOn(m, ids)) this.goOn(m, ids, { say, gone });
    else {
      if (m) { m.stop = true; await m.going; }
      if (m && (this.minds.get(id) !== m || m.turn !== turn)) return false;
      if (gone() || this.o.busy() || this.going >= (this.o.together ?? 2)) return false;
      if (!m) {
        if (!this.room()) return false;
        this.minds.set(id, (m = { s: this.o.start(ids), turn, going: null, at: 0, ids, line: [], now: { say, gone }, stop: false, asked: false }));
      }
      const mind = m;
      mind.s.truncate(shared(mind.s.tokens, ids));
      if (this.o.fit) mind.s = this.o.fit(mind.s, ids.length);
      Object.assign(mind, { ids, now: { say, gone }, stop: false, at: Date.now() });
      say(mind.s.tokens.length);
      if (mind.s.tokens.length < ids.length) mind.going = this.run(mind).then(
        () => { mind.going = null; mind.at = Date.now(); },
        () => { mind.going = null; if (this.minds.get(id) === mind) this.minds.delete(id); },
      );
    }
    const mind = m;
    await mind.going;
    return this.minds.get(id) === mind && mind.turn === turn && mind.s.tokens.length === ids.length;
  }

  /** The question is here. Hands over what was read for it, as soon as what is under way has landed. With `rest`, all that is to be read before the
   *  answer, a reading that is under way goes on to its end without a stop, and `now` hears of it: first how much had been read by then. */
  async take(id: string, rest?: number[], now?: Reader<Part>): Promise<Session | null> {
    const m = this.minds.get(id);
    if (!m) return null;
    m.turn++;
    if (rest && now && this.goesOn(m, rest)) { m.asked = true; this.goOn(m, rest, now); } else m.stop = true;
    await m.going;
    if (this.minds.get(id) !== m) return null;
    this.minds.delete(id);
    return m.s;
  }

  /** Others need the memory. */
  clear() {
    for (const m of this.minds.values()) { m.turn++; m.stop = true; }
    this.minds.clear();
  }
}
