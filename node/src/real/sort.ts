// Puts every line of a list into one of a few kinds. The model reads the line and we look at which name it would say next, among the
// names of the kinds only: one trip a line, and never an answer that isn't one of them.

/** The names as the model would write them, and where they part ways. */
export type Kinds = { /** Tokens every name starts with: they are read with the line. */ lead: number[]; ways: Ways };
/** What may come here: a token that settles the kind, or one that several names share. */
type Ways = { ids: number[]; to: (number | Ways)[] };

export function kindsOf(spelled: readonly (readonly number[])[]): Kinds {
  let n = 0;
  const first = spelled[0];
  while (spelled.every((s) => n < s.length && s[n] === first[n])) n++;
  const part = (some: number[], depth: number): Ways => {
    const ids = [...new Set(some.map((k) => spelled[k][depth]))];
    if (ids.includes(undefined as unknown as number)) throw new Error('one name is the start of another');
    return { ids, to: ids.map((id) => { const here = some.filter((k) => spelled[k][depth] === id); return here.length === 1 ? here[0] : part(here, depth + 1); }) };
  };
  return { lead: first.slice(0, n), ways: part(spelled.map((_, k) => k), n) };
}

/** `sure`: how much of what the model would have said among these names is this one. */
export type Said = { kind: number; sure: number };

/** Goes on from `after`, what the model wants once the line and the lead are read, until one kind is left. */
export async function decide(ways: Ways, after: Float64Array, read: (token: number) => Promise<Float64Array>): Promise<Said> {
  let sure = 1;
  for (let w = ways, l = after; ; ) {
    const here = w.ids.map((id) => l[id]), max = Math.max(...here), best = here.indexOf(max), to = w.to[best];
    sure /= here.reduce((n, v) => n + Math.exp(v - max), 0);
    if (typeof to === 'number') return { kind: to, sure };
    l = await read(w.ids[best]);
    w = to;
  }
}

/**
 * What is asked, and the answer up to the first line. Each kind stands there with an example made of nothing but its name, once in the
 * order they came and once backwards: a small model leans to the name it saw last, and without examples to names it likes
 *.
 */
export const asking = (kinds: readonly string[]) => ({
  ask: `Sort each line into one of: ${kinds.join(', ')}.`,
  reply: [...kinds, ...[...kinds].reverse()].map((k) => `Text: something about ${k}\nKind: ${k}\n`).join('') + 'Text: ',
});
/** Behind the line, and what a name stands between. */
export const KIND = '\nKind:', spelledOut = (kind: string) => ` ${kind}\n`;

export const MOST_LINES = 100, MOST_KINDS = 8, LINE = 400, NAME = 40;
/** What somebody sent, or what is wrong with it. No lines: the kinds are read, so that the lines can come later. */
export function sortingOf(body: { kinds?: unknown; lines?: unknown }): { kinds: string[]; lines: string[] } | string {
  const clean = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '');
  if (!Array.isArray(body?.kinds) || !Array.isArray(body.lines)) return 'body must be JSON: {kinds: [names], lines: [texts]}';
  const kinds = body.kinds.map(clean), lines = body.lines.map(clean);
  if (kinds.length < 2 || kinds.length > MOST_KINDS) return `name 2 to ${MOST_KINDS} kinds`;
  if (kinds.some((k) => !k || k.length > NAME)) return `a kind needs a name of 1 to ${NAME} letters`;
  if (new Set(kinds.map((k) => k.toLowerCase())).size < kinds.length) return 'two kinds have the same name';
  if (lines.length > MOST_LINES) return `send up to ${MOST_LINES} lines at a time`;
  if (lines.some((l) => l.length > LINE)) return `a line can be up to ${LINE} letters`;
  return { kinds, lines };
}
