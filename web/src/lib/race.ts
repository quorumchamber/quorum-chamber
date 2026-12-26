// The live demo against a recording of itself: the same page, the same question and the same dice, on December 25 before
// reading was made quicker, and now. web/src/data/race.json is a recorded run with its texts.
import raw from '../data/race.json' with { type: 'json' };
import type { ChatBody } from './floor.ts';

type Recording = {
  at: string; intro: string; ask: string; body: { maxTokens: number; temperature: number; seed: string };
  /** Milliseconds from the press, as the one who asked saw them. `reused`: tokens the demo had read before. */
  start: { ms: number; promptTokens: number; reused: number };
  /** When each batch was read, and its tokens. */
  read: [number, number][];
  /** When each piece of the answer came. */
  pieces: [number, string][];
  done: { tokens: number; fingerprint: string };
};
export const OLD = raw as unknown as Recording;

/** The first word of the recorded answer, and its last. */
export const FIRST = OLD.pieces[0][0], LAST = OLD.pieces[OLD.pieces.length - 1][0];

/** What both sides are asked. */
export const ASKED: ChatBody = { messages: [{ role: 'system', content: OLD.intro }, { role: 'user', content: OLD.ask }], ...OLD.body };

/** The page in the pieces it was read in. `end`: tokens of the whole question that have been read by then. A token isn't a letter, so where a piece ends is right to about a word. */
export const PARTS: readonly { text: string; end: number }[] = (() => {
  const { ask, start: { promptTokens, reused }, read } = OLD, out: { text: string; end: number }[] = [];
  let from = 0, end = reused;
  for (const [, tokens] of read) {
    end += tokens;
    const about = Math.round((ask.length * (end - reused)) / (promptTokens - reused)), to = end >= promptTokens ? ask.length : ask.indexOf(' ', about) + 1 || ask.length;
    out.push({ text: ask.slice(from, to), end });
    from = to;
  }
  return out;
})();
/** How many of those pieces are read once `got` tokens are. */
export const partsRead = (got: number) => PARTS.filter((p) => p.end <= got).length;

/** The recording `ms` after its Ask. */
export const oldAt = (ms: number) => ({
  got: ms < OLD.start.ms ? 0 : OLD.start.reused + OLD.read.reduce((sum, [at, tokens]) => sum + (at <= ms ? tokens : 0), 0),
  said: OLD.pieces.filter(([at]) => at <= ms).map(([, text]) => text).join(''),
  clock: Math.min(ms, FIRST),
  over: ms >= LAST,
});

/** 22506 → "22.5", 383 → "0.4". */
export const secs = (ms: number) => (ms / 1000).toFixed(1);
/** How it went, with the numbers people see: 22.5 less 4.4 is 18.1. */
export const ahead = (ms: number) => (Math.round(FIRST / 100) - Math.round(ms / 100)) / 10;
