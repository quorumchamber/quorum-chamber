// The forty questions of /system-prompt/ with the answers the live model gave on December 26, 2026: once with what we used to tell
// it before every question, and once with one plain line. Nothing is drawn by lot, so the plain ones come out the same every time.
import kept from '../data/forty.json' with { type: 'json' };
import { FORTY } from './forty.ts';
import { messagesOf } from './again.ts';

export type Answer = { said: string; right: boolean };
export const PLAIN = messagesOf('', 'plain')[0].content, OURS = messagesOf('', 'first')[0].content;
/** Letters a prompt may have here: about 550 tokens. */
export const LONGEST = 2400;

export type Try = { name: string; prompt: string; kept: Answer[] };

/** Bigger models write in bold and in display fractions; that isn't part of the answer. */
const plainly = (t: string) => t.replace(/\*\*/g, '').replace(/\\[dt]frac/g, '\\frac');
export const judge = (i: number, said: string): Answer => ({ said: said.trim(), right: FORTY[i][2].test(plainly(said.trim())) });

const graded = (all: string[]): Answer[] => all.map((said, i) => judge(i, said));
export const WITH_PLAIN = graded(kept.plain), WITH_OURS = graded(kept.ours);
/** Prompts to start from, each with what the live model answered after it. */
export const TRIES: readonly Try[] = [{ name: 'Ours', prompt: OURS, kept: WITH_OURS }, ...kept.tries.map((t) => ({ name: t.name, prompt: t.prompt, kept: graded(t.said) }))];
export const right = (all: readonly (Answer | undefined)[]) => all.filter((a) => a?.right).length;

/** What the live model is asked for question `i`. */
export const askOf = (prompt: string, i: number) => ({ messages: [{ role: 'system' as const, content: prompt }, { role: 'user' as const, content: FORTY[i][1] }], maxTokens: kept.maxTokens, temperature: 0, seed: 'forty' });

/** Questions the prompt got wrong that the plain line got right, and the other way round. */
export const lost = (all: readonly (Answer | undefined)[], plain: readonly (Answer | undefined)[] = WITH_PLAIN) => all.flatMap((a, i) => (a && !a.right && plain[i]?.right ? [i] : []));
export const won = (all: readonly (Answer | undefined)[], plain: readonly (Answer | undefined)[] = WITH_PLAIN) => all.flatMap((a, i) => (a?.right && plain[i] && !plain[i].right ? [i] : []));
