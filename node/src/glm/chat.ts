// A conversation as GLM-5.2, GLM-5.4 and GLM-4.7-Flash read it: their published chat templates. 5.2 and 4.7-Flash are asked to
// answer straight away.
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
};
export const GLM52: Speech = { name: 'GLM-5.2', owner: 'zai-org', thinks: false };
/** Its template always leaves room to think, so it is asked for the least of it. */
export const GLM54: Speech = { name: 'GLM-5.4', owner: 'zai-org', opens: 'Reasoning Effort: Low', thinks: true };

export const FLASH: Speech = { name: 'GLM-4.7-Flash', owner: 'zai-org', thinks: false, bare: true };

/** The model ends its turn with any of these: end of text, the user's mark, the mark for something it observed. */
export const GLM_STOPS = [154820, 154827, 154829];

export const mark = (tok: Words, text: string) => {
  const ids = tok.encode(text);
  if (ids.length !== 1) throw new Error(`this model has no mark ${text}`);
  return ids[0];
};

/** The tokens of every conversation that starts with this intro. */
export const introTokens = (tok: Words, intro: string, speech = GLM52) => chatTokens(tok, [{ role: 'system', content: intro }], speech).slice(0, speech.thinks || speech.bare ? -2 : -3);

/** Turns to tokens. What people typed stays text, so nobody can write the model's marks into a message. */
export function chatTokens(tok: Words, turns: Turn[], speech = GLM52): number[] {
  const m = (text: string) => mark(tok, text), out = [m('[gMASK]'), m('<sop>')], none = speech.bare ? ['</think>'] : ['<think>', '</think>'];
  if (speech.opens) out.push(m('<|system|>'), ...tok.encodeText(speech.opens));
  for (const { role, content } of turns) {
    out.push(m(`<|${role}|>`));
    if (role === 'assistant') out.push(...none.map(m));
    out.push(...tok.encodeText(role === 'assistant' ? content.trim() : content));
  }
  return [...out, m('<|assistant|>'), ...(speech.thinks ? ['<think>'] : none).map(m)];
}
