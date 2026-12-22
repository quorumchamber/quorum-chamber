// A conversation as GLM-5.2 reads it: the published chat template, answering straight away instead of thinking first.
import type { Tokenizer } from '../real/tokenizer.ts';

export type Words = Pick<Tokenizer, 'encode' | 'encodeText' | 'stream'>;
export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };

/** The model ends its turn with any of these: end of text, the user's mark, the mark for something it observed. */
export const GLM_STOPS = [154820, 154827, 154829];

const mark = (tok: Words, text: string) => {
  const ids = tok.encode(text);
  if (ids.length !== 1) throw new Error(`this model has no mark ${text}`);
  return ids[0];
};

/** The tokens of every conversation that starts with this intro. */
export const introTokens = (tok: Words, intro: string) => chatTokens(tok, [{ role: 'system', content: intro }]).slice(0, -3);

/** Turns to tokens. What people typed stays text, so nobody can write the model's marks into a message. */
export function chatTokens(tok: Words, turns: Turn[]): number[] {
  const m = (text: string) => mark(tok, text), out = [m('[gMASK]'), m('<sop>')];
  for (const { role, content } of turns) {
    out.push(m(`<|${role}|>`));
    if (role === 'assistant') out.push(m('<think>'), m('</think>'));
    out.push(...tok.encodeText(role === 'assistant' ? content.trim() : content));
  }
  return [...out, m('<|assistant|>'), m('<think>'), m('</think>')];
}
