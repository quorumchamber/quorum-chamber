// An answer somebody just got on the live page, handed to /word/ once, so the words they follow to Solana are their own.
import type { Token } from './wordtrace.ts';

const KEY = 'quorum:told';
export type Carried = { q: string; tokens: Token[] };
let held: Carried | null = null;

export function leaveTold(q: string, tokens: Token[]) {
  held = { q, tokens: tokens.map(({ text, e }) => ({ text, e })) };
  try { sessionStorage.setItem(KEY, JSON.stringify(held)); } catch {}
}

export function takeTold(): Carried | null {
  let told = held;
  held = null;
  try { told ??= JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Carried | null; sessionStorage.removeItem(KEY); } catch {}
  return told && typeof told.q === 'string' && Array.isArray(told.tokens) && told.tokens.length ? told : null;
}
