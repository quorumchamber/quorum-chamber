// A conversation as GLM-5.2, GLM-5.4, GLM-4.7-Flash and Ling-3.0-tiny read it: their published chat templates. All but 5.4
// are asked to answer straight away.
import type { Tokenizer } from '../real/tokenizer.ts';

export type Words = Pick<Tokenizer, 'encode' | 'encodeText' | 'stream'>;
export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };

/** How one model's template writes a conversation. */
export type Speech = {
  name: string; owner: string;
  /** What its makers write before every conversation. */
  opens?: string;
  /** It writes down what it thinks first, up to `</think>`, and answers after that. */
  thinks: boolean;
  /** An answer nothing was thought before starts with `</think>` alone. */
  bare?: boolean;
  /** It names who speaks between two marks, and every message has a mark at its end. What to do about thinking is written in the first one. */
  named?: boolean;
  /** What it ends its turn with, where that is not GLM's. */
  stops?: number[];
};
export const GLM52: Speech = { name: 'GLM-5.2', owner: 'zai-org', thinks: false };
/** Its template always leaves room to think, so it is asked for the least of it. */
export const GLM54: Speech = { name: 'GLM-5.4', owner: 'zai-org', opens: 'Reasoning Effort: Low', thinks: true };

export const FLASH: Speech = { name: 'GLM-4.7-Flash', owner: 'zai-org', thinks: false, bare: true };

/** Ends its turn with the mark at the end of a message, or of the text. */
export const LING: Speech = { name: 'Ling-3.0-tiny', owner: 'inclusionAI', thinks: false, named: true, stops: [156895, 156892] };
const NAMES = { system: 'SYSTEM', user: 'HUMAN', assistant: 'ASSISTANT' };

/** GLM ends its turn with any of these: end of text, the user's mark, the mark for something it observed. */
export const GLM_STOPS = [154820, 154827, 154829];

export const mark = (tok: Words, text: string) => {
  const ids = tok.encode(text);
  if (ids.length !== 1) throw new Error(`this model has no mark ${text}`);
  return ids[0];
};

/** The marks a message opens with, which nobody can type. */
export const openers = (tok: Words, speech = GLM52) => new Set((speech.named ? ['<role>'] : ['<|system|>', '<|user|>', '<|assistant|>']).map((m) => mark(tok, m)));

/** The tokens of every conversation that starts with this intro. */
export const introTokens = (tok: Words, intro: string, speech = GLM52) => written(tok, [{ role: 'system', content: intro }], speech);

/** Turns to tokens, up to where the model begins its answer. What people typed stays text, so nobody can write the model's marks into a message. */
export function chatTokens(tok: Words, turns: Turn[], speech = GLM52): number[] {
  const m = (text: string) => mark(tok, text);
  if (speech.named) return [...written(tok, turns, speech), ...opened(tok, 'assistant')];
  return [...written(tok, turns, speech), m('<|assistant|>'), ...(speech.thinks ? ['<think>'] : without(speech)).map(m)];
}

/** What stands before an answer nothing was thought before. */
const without = (speech: Speech) => (speech.bare ? ['</think>'] : ['<think>', '</think>']);

/** How a named message begins. */
const opened = (tok: Words, role: Turn['role']) => [
  mark(tok, '<role>'), ...tok.encodeText(NAMES[role]), mark(tok, '</role>'), ...(role === 'assistant' ? [...tok.encodeText('\n'), mark(tok, '<think>'), mark(tok, '</think>')] : []),
];

function written(tok: Words, turns: Turn[], speech: Speech): number[] {
  if (speech.named) {
    const [first, ...rest] = turns[0]?.role === 'system' ? turns : [{ role: 'system' as const, content: '' }, ...turns], off = 'detailed thinking off';
    return [{ ...first, content: first.content ? `${first.content}\n${off}` : off }, ...rest].flatMap(({ role, content }) => [...opened(tok, role), ...tok.encodeText(content), mark(tok, '<|role_end|>')]);
  }
  const m = (text: string) => mark(tok, text), out = [m('[gMASK]'), m('<sop>')];
  if (speech.opens) out.push(m('<|system|>'), ...tok.encodeText(speech.opens));
  for (const { role, content } of turns) {
    out.push(m(`<|${role}|>`));
    if (role === 'assistant') out.push(...without(speech).map(m));
    out.push(...tok.encodeText(role === 'assistant' ? content.trim() : content));
  }
  return out;
}
