// What an answer says that its page doesn't: the numbers and names that stand nowhere in the text the model was given, nor in the
// question. Worked out in the visitor's browser by comparing words. It can't tell whether an answer is right, only what the
// model brought along by itself.

export type Mark = { text: string; /** Where it stands in the answer. */ from: number; to: number };

/** Words that get a capital without naming anything. */
const PLAIN = new Set(`a an the this that these those it its he she they we you i his her their our your my as at by for from in into of on or and but nor so to with without if when while where who whom whose what which why how is are was were be been being has have had do does did can could may might must shall should will would not no yes there here then than also however therefore thus hence overall additionally moreover furthermore finally only according based given during after before since until within between among through over under about above below because although though unlike like instead despite both some many most more few several other another such each all mr mrs ms dr sir prof saint st answer question text page article source note title author one two three four five six seven eight nine ten first second third`.split(' '));
const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** Small words inside a name: The Man in the High Castle, University of Bologna. */
const LINKS = /^(?:\s+(?:of|the|in|on|de|la|del|der|van|von|di|da|a|an|to|for)){1,3}\s+$/;

/** Quotes and dashes of one kind. As long as before, so places stay the same. */
const even = (t: string) => t.replace(/[’‘]/g, "'").replace(/[‐‑‒–—−]/g, '-');
const fold = (t: string) => t.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
const NUMBER = /\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g, WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** The first letters are enough for a name: Italy and Italian, Paris and Parisian. */
const stem = (w: string) => { const t = fold(w).replace(/'s$|'$/, '').slice(0, 5); return PEOPLE[t] ?? t.replace(/y$/, 'i'); };
/** And for these they aren't: whoever is French comes from France. */
const PEOPLE: Record<string, string> = { frenc: 'franc', spani: 'spain', briti: 'brita', polis: 'polan', dutch: 'nethe', swedi: 'swede', danis: 'denma', finni: 'finla', turki: 'turke', greek: 'greec', irish: 'irela', scott: 'scotl', welsh: 'wales', engli: 'engla', chine: 'china', swiss: 'switz', norwe: 'norwa' };
const value = (n: string) => Number(n.replace(/,/g, '')), places = (n: string) => n.split('.')[1]?.length ?? 0;

function known(text: string) {
  const t = even(text), numbers = (t.match(NUMBER) ?? []).map((n) => [value(n), places(n)] as const), words = new Set<string>();
  for (const w of t.match(WORD) ?? []) { words.add(stem(w)); const i = SMALL.indexOf(w.toLowerCase()); if (i >= 0) numbers.push([i, 0]); }
  // Names in a row also stand for their first letters: United States, US.
  for (const run of t.match(/\p{Lu}\p{L}+(?:(?: of| the| and| for)* \p{Lu}\p{L}+)+/gu) ?? []) {
    const heads = (run.match(/\p{Lu}(?=\p{L})/gu) ?? []).join('').toLowerCase();
    for (let i = 0; i < heads.length; i++) for (let j = i + 2; j <= Math.min(heads.length, i + 6); j++) words.add(heads.slice(i, j));
  }
  return {
    /** The same number, or one of the two rounded to the places of the other. */
    number: (n: string) => numbers.some(([v, p]) => { const least = Math.min(p, places(n)); return v === value(n) || ((p > 0 || places(n) > 0) && least > 0 && v.toFixed(least) === value(n).toFixed(least)); }),
    word: (w: string) => words.has(stem(w)),
  };
}

/** The numbers and names of an answer that the text doesn't have, in the order they come, each once. */
export function unsaid(answer: string, given: string, q = ''): Mark[] {
  const has = known(`${given}\n${q}`), blank = (m: string) => ' '.repeat(m.length);
  // Neither stars and hashes nor the counting of a list are something it says.
  const text = even(answer).replace(/[*_`#]/g, ' ').replace(/^[ \t]*(?:\d{1,2}[.)]|[-•])(?=\s)/gm, blank), marks: Mark[] = [];
  let before = '', end = 0;
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+(?:[.,'&-][\p{L}\p{M}\p{N}]+)*/gu)) {
    const w = m[0], from = m.index, to = from + w.length, gap = text.slice(end, from), initial = /^\p{Lu}$/u.test(before);
    const starts = !before || /\n|:\s*$/.test(gap) || (/[.!?]["')\]]*\s/.test(gap) && !initial);
    before = w; end = to;
    if (/^\d/.test(w)) {
      const n = w.match(NUMBER)![0], rest = w.slice(n.length);
      if (!has.number(n) && !(rest && has.word(w))) marks.push({ text: w.replace(/^([\d.,]+)(?:st|nd|rd|th|s)$/, '$1'), from, to });
      continue;
    }
    const bare = w.replace(/'\p{L}+$/u, '');
    if (!/^\p{Lu}/u.test(w) || PLAIN.has(bare.toLowerCase()) || w.length < 2) continue;
    // The first word of a sentence has a capital whatever it is: it counts only when another name follows, or when it has a second one.
    if (starts && !/\p{Lu}/u.test(bare.slice(1)) && !/^ \p{Lu}[\p{L}.]/u.test(text.slice(to, to + 3))) continue;
    if (!(bare.match(WORD) ?? []).some((p) => (p.length > 1 || bare.length < 3) && !has.word(p))) continue;
    const last = marks.at(-1), between = last && text.slice(last.to, from), stop = from + bare.length;
    if (last && !/^\d/.test(last.text) && (/^ (\p{Lu}\. )*$/u.test(between!) || LINKS.test(between!))) { last.to = stop; last.text = answer.slice(last.from, stop); }
    else marks.push({ text: answer.slice(from, stop), from, to: stop });
  }
  return marks;
}

const kept = new Map<string, { given: string; marks: Mark[] }>();
/** The same, kept for the answers on the screen: a long page isn't gone through again each time one is drawn. */
export function marksIn(answer: string, given: string, q: string): Mark[] {
  const key = `${q}\n${answer}`, had = kept.get(key);
  if (had?.given === given) return had.marks;
  const marks = unsaid(answer, given, q);
  kept.set(key, { given, marks });
  if (kept.size > 24) kept.delete(kept.keys().next().value!);
  return marks;
}

/** Whether an answer has a number or a name in it at all. */
export const hasAny = (answer: string) => unsaid(answer, '').length > 0;

/** Which of an answer's tokens have a mark on them. */
export function markedToks(texts: readonly string[], marks: readonly Mark[]): boolean[] {
  let at = 0;
  return texts.map((t) => { const from = at + (t.length - t.trimStart().length), to = (at += t.length); return marks.some((m) => m.from < to && m.to > from); });
}

/** Each of them named once. */
export const names = (marks: readonly Mark[]) => marks.map((m) => m.text).filter((t, i, all) => all.findIndex((x) => fold(x) === fold(t)) === i);
