// "Which seat are you?" Somebody writes a line about themselves, the live demo says what it makes of it, and the seat
// it called far more often than usual while it wrote is theirs. The same line always gives the same answer and the same seat.

export const LAYERS = 16, EXPERTS = 64, SEATS = LAYERS * EXPERTS;
/** Room for a line. A longer one is mostly about the length of its answer. */
export const MOST = 140;

/** What the demo is asked. `usual` was measured on answers to this same question, so a change here needs a new measurement: node web/devtools/which.mjs */
export const question = (line: string): { role: 'system' | 'user'; content: string }[] => [
  { role: 'system', content: 'People tell you one thing about themselves. Answer each of them with one short sentence, warm and a little funny, about what that says about them. Speak to them as "you" and stay with what they told you.' },
  { role: 'user', content: tidy(line) },
];

/** A phone types a curly apostrophe and a careful person a full stop. Neither should change somebody's seat. */
export const tidy = (line: string) => line.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim().replace(/(^|[^.])\.$/, '$1');

/** An answer that ran out of room, back to its last whole sentence. */
export const whole = (text: string) => { const t = text.trim(); return /[.!?…)"'\p{Emoji_Presentation}]$/u.test(t) ? t : /^(.*[.!?])\s/su.exec(t)?.[1] ?? (t && `${t}…`); };

/** The seats one word called, from the experts each layer asked. */
export const seatsOf = (e: number[][]) => e.flatMap((experts, layer) => experts.map((x) => layer * EXPERTS + x));

export type Yours = { seat: number; /** the tokens it worked on */ words: number; of: number; /** the part of the tokens it works on in answers to other lines */ usual: number };

/** The seat whose number of words is hardest to explain by how often it is called anyway. */
export function pick(words: number[][], usual: ArrayLike<number>): Yours | null {
  const n = words.length, count = new Array<number>(SEATS).fill(0);
  for (const w of words) for (const s of w) count[s]++;
  let best: Yours | null = null, top = 0;
  for (let seat = 0; seat < SEATS; seat++) {
    const q = count[seat] / n, p = Math.max(usual[seat], 0.01);
    if (!(q > p)) continue;
    const odd = n * (q * Math.log(q / p) + (q < 1 ? (1 - q) * Math.log((1 - q) / (1 - p)) : 0));
    if (odd > top) { top = odd; best = { seat, words: count[seat], of: n, usual: usual[seat] }; }
  }
  return best;
}

/** Whose link this is: `?friend=926` was sent by somebody on seat 926. Their number is all a link carries, never their line. */
export function friendOf(search: string): number | null {
  const v = new URLSearchParams(search).get('friend') ?? '';
  return /^\d{1,4}$/.test(v) && Number(v) < SEATS ? Number(v) : null;
}

/** What two friends have in common. `calls` is how many tokens of your answer each seat worked on. */
export function together(friend: number, yours: Pick<Yours, 'seat' | 'of'>, calls: ArrayLike<number>): string {
  const name = friend.toLocaleString('en-US'), c = calls[friend];
  if (friend === yours.seat) return `Your friend is seat ${name} too. Out of ${SEATS.toLocaleString('en-US')} experts, you two called the same one.`;
  return `Your friend is seat ${name}. ${c ? `That one worked on ${c} of your ${yours.of} tokens as well.` : 'Your answer never called that one.'}`;
}

export const unpack = (b64: string) => Float32Array.from(atob(b64), (c) => c.charCodeAt(0) / 200);
