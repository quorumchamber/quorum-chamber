// Puts every line of a list into one of a few kinds. The model reads a line and we look at what it would say next, among the names
// of the kinds only. That is one trip a line. A small model likes some names whatever it reads, so what it says to a line with
// nothing in it is taken off first.

/** The names as the model would write them, and where they part ways. */
export type Kinds = { /** Tokens every name starts with: they are read with the line. */ lead: number[]; ways: Ways };
/** What may come here: a token that settles the kind, or one that several names share. */
type Ways = { at: string; ids: number[]; to: (number | Ways)[] };

export function kindsOf(spelled: readonly (readonly number[])[]): Kinds {
  let n = 0;
  const first = spelled[0];
  while (spelled.every((s) => n < s.length && s[n] === first[n])) n++;
  const part = (some: number[], depth: number, at: string): Ways => {
    const ids = [...new Set(some.map((k) => spelled[k][depth]))];
    if (ids.includes(undefined as unknown as number)) throw new Error('one name is the start of another');
    return { at, ids, to: ids.map((id) => { const here = some.filter((k) => spelled[k][depth] === id); return here.length === 1 ? here[0] : part(here, depth + 1, `${at} ${id}`); }) };
  };
  return { lead: first.slice(0, n), ways: part(spelled.map((_, k) => k), n, '') };
}

/** How likely each of these tokens is next to the others, as logarithms. */
function among(l: Float64Array, ids: readonly number[]): number[] {
  const max = Math.max(...ids.map((i) => l[i])), sum = Math.log(ids.reduce((n, i) => n + Math.exp(l[i] - max), 0)) + max;
  return ids.map((i) => l[i] - sum);
}

export type Said = { kind: number; /** From 1 over the number of kinds to 1. */ sure: number; /** Of the first token, for tuning. */ raw: number[] };
/** What the model leans to without having read anything, by the place in the names. */
export type Lean = Map<string, number[]>;

/** Reads on from `after`, what the model wants once the line and the lead are read, until one kind is left. */
export async function decide(ways: Ways, after: Float64Array, read: (token: number) => Promise<Float64Array>, lean?: Lean): Promise<Said> {
  let sure = 1, raw: number[] | null = null;
  for (let w = ways, l = after; ; ) {
    const here = among(l, w.ids), off = lean?.get(w.at), score = here.map((v, i) => v - (off?.[i] ?? 0)), max = Math.max(...score), best = score.indexOf(max);
    raw ??= here;
    sure /= score.reduce((n, v) => n + Math.exp(v - max), 0);
    const to = w.to[best];
    if (typeof to === 'number') return { kind: to, sure, raw };
    l = await read(w.ids[best]);
    w = to;
  }
}

/** Every place where names part ways, with what the model leans to there. */
export async function leanOf(ways: Ways, after: Float64Array, read: (tokens: number[]) => Promise<Float64Array>): Promise<Lean> {
  const lean: Lean = new Map([[ways.at, among(after, ways.ids)]]);
  const down = async (w: Ways, on: number[]) => {
    for (const [i, to] of w.to.entries()) if (typeof to !== 'number') {
      const here = [...on, w.ids[i]];
      lean.set(to.at, among(await read(here), to.ids));
      await down(to, here);
    }
  };
  await down(ways, []);
  return lean;
}

export const MOST_LINES = 100, MOST_KINDS = 8, LINE = 400, NAME = 40;
export type Sorting = { kinds: string[]; lines: string[]; words: Words };
/** What goes around a line and a name. */
export type Words = { /** What is asked. */ ask: string; /** How the answer begins. The line stands in one of the two. */ reply: string; begin: string; end: string; blank: string; lean: number; many: number };
export const WORDS: Words = { ask: 'Sort this into one of: {kinds}.\n\nText: {line}', reply: '', begin: '"', end: '"', blank: 'N/A', lean: 1, many: 12 };

/** What somebody sent, or what is wrong with it. */
export function sortingOf(body: { kinds?: unknown; lines?: unknown; try?: Partial<Words> }): Sorting | string {
  const clean = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '');
  if (!Array.isArray(body.kinds) || !Array.isArray(body.lines)) return 'body must be JSON: {kinds: [names], lines: [texts]}';
  const kinds = body.kinds.map(clean), lines = body.lines.map(clean);
  if (kinds.length < 2 || kinds.length > MOST_KINDS) return `name 2 to ${MOST_KINDS} kinds`;
  if (kinds.some((k) => !k || k.length > NAME)) return `a kind needs a name of 1 to ${NAME} letters`;
  if (new Set(kinds.map((k) => k.toLowerCase())).size < kinds.length) return 'two kinds have the same name';
  if (!lines.length || lines.length > MOST_LINES) return `send 1 to ${MOST_LINES} lines`;
  if (lines.some((l) => l.length > LINE)) return `a line can be up to ${LINE} letters`;
  const words = { ...WORDS, ...body.try };
  return { kinds, lines, words: { ...words, many: Math.max(1, Math.min(32, Math.floor(words.many) || 1)) } };
}
