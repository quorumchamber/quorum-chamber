// A text with things in no order, and the table a model makes of it: what is asked, how the rows are read while they come, where
// in the text each cell was cut from, and what goes to a spreadsheet.

/** A message or a note. In a longer text this small model puts one thing's words into another one's row. */
export const LONGEST = 1200, MOST_COLUMNS = 6, COLUMN = 24;
/** What is longer than the first of these goes in pieces of the second. Much shorter ones and it begins to make things up. */
const WHOLE = 450, PIECE = 350, FIELD = 80;
/** What did best of six ways to say it. */
export const ASK = 'Write a row for each thing in the text above, in the same order. Leave none out. Keep every field short, with words from the text.';

/** Small messes to begin with. The first one is on the page with the answer it got (data/table.json). */
export const TRIES: readonly { name: string; columns: readonly string[]; text: string }[] = [
  { name: 'Invoices', columns: ['invoice', 'client', 'total', 'late'], text: 'Morning! Can you chase these today? Invoice 2041, Brightside Dental, $1,280, nine days late. Kaya Studio still owes us $640 on invoice 2044, that one is only 2 days late. And 2050, Omni Parks, $3,975.50, three weeks late already!!' },
  { name: 'A trip', columns: ['day', 'place', 'plan'], text: 'So the plan: Friday we land in Porto and just walk along the river. Saturday is Douro, wine tasting at noon. Sunday Aveiro for the boats, and on Monday we stay in Lisbon and do nothing at all' },
  { name: 'Flat hunt', columns: ['street', 'rooms', 'rent', 'problem'], text: 'saw 3 places today. 14 Mill Lane, two bedrooms, 1,150 a month but the kitchen is tiny. Station Road is a 1 bed for 890, very loud street. last one 7 Orchard Close, 3 bedrooms, 1,600, no parking' },
  { name: 'Seating', columns: ['guest', 'table', 'food'], text: 'seating!! aunt Rosa table 4, vegetarian. The Millers are at table 2, both fish. Uncle Ben goes to table 7 (far from Rosa), beef. And little Tim sits at table 2 too, kids menu' },
];

/** The names a form can have: no empty ones, none twice. */
export const named = (columns: readonly string[]) => {
  const all: string[] = [];
  for (const c of columns.map((x) => x.trim()).filter(Boolean)) { let n = c; for (let i = 2; all.includes(n); i++) n = `${c} ${i}`; all.push(n); }
  return all;
};
/** `none`: there may be nothing in it. Everywhere else a row is begun without asking whether there is one. */
export const askOf = (text: string, columns: readonly string[], none = false) => ({
  messages: [{ role: 'user' as const, content: `${text}\n\n${ASK}` }],
  form: { type: 'array', ...(!none && { minItems: 1 }), items: { type: 'object', properties: Object.fromEntries(columns.map((c) => [c, { type: 'string', maxLength: FIELD }])) } },
  // Room for every word of it and the form around them. One that goes on for longer is making things up.
  maxTokens: Math.min(1200, Math.max(140, Math.round(text.length * (0.6 + 0.12 * columns.length)))),
  temperature: 0,
});

/** Some of the text, its place in the whole, and what the model has said about it. `rest`: what it left out the first time. */
export type Part = { readonly at: number; readonly text: string; said: string; readonly rest?: true };
const part = (at: number, text: string): Part => ({ at, text, said: '' });
/** The text in parts that end where a line or a sentence does. */
export function partsOf(text: string): Part[] {
  if (text.length <= WHOLE) return [part(0, text)];
  const all: Part[] = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + PIECE);
    if (end < text.length) {
      const here = text.slice(at, end), ends = [/\n\s*\n(?![^]*\n\s*\n)/, /\n(?![^]*\n)/, /[.!?;]\s(?![^]*[.!?;]\s)/, /\s(?!.*\s)/s].map((r) => { const m = r.exec(here); return m ? m.index + m[0].length : 0; });
      end = at + (ends.find((e) => e > PIECE / 2) || Math.max(...ends) || PIECE);
    }
    if (text.slice(at, end).trim()) all.push(part(at, text.slice(at, end)));
    at = end;
  }
  return all;
}

const unquote = (s: string): string => { for (let t = s; ; t = t.slice(0, -1)) try { return JSON.parse(`"${t}"`); } catch { if (!t) return ''; } };
/** The rows of an answer that may still be coming: the last cell can be half written. */
export function rowsIn(said: string): string[][] {
  const rows: string[][] = [];
  let value = false;
  for (let i = 0; i < said.length; i++) {
    if (said[i] === '{') { rows.push([]); value = false; } else if (said[i] === ':') value = true;
    else if (said[i] === '"') {
      let end = i + 1;
      while (end < said.length && said[end] !== '"') end += said[end] === '\\' ? 2 : 1;
      if (value) rows.at(-1)?.push(unquote(said.slice(i + 1, end)));
      value = false; i = end;
    }
  }
  return rows;
}

export type Cut = readonly [from: number, to: number];
const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** The same letters whatever their size, one blank for many, and 1,280 as 1280. `at` leads back to the text. */
function even(text: string) {
  const at: number[] = [];
  let low = '';
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (c === ',' && /\d/.test(text[i - 1] ?? '') && /^\d{3}(?!\d)/.test(text.slice(i + 1, i + 5))) continue;
    if (/\s/.test(c)) { if (low.endsWith(' ')) continue; c = ' '; }
    c = c.replace(/[’‘]/, "'").replace(/[“”]/, '"').replace(/[‐‑‒–—−]/, '-');
    low += c.toLowerCase().length === 1 ? c.toLowerCase() : c; at.push(i);
  }
  return { low, at, words: Array.from(low.matchAll(/[\p{L}\p{M}\p{N}]+(?:[.:'@-][\p{L}\p{M}\p{N}]+)*/gu), (m) => ({ w: m[0], from: m.index, to: m.index + m[0].length })) };
}
/** How many small words may stand between those of a cell: it says "tiny kitchen" where the text has "the kitchen is tiny". */
const BETWEEN = 2;
/** Every place where a cell stands in the text as words of its own: 12 isn't in 12.50. When it does nowhere, where its words are close together. */
function all(cell: string, { low, at, words }: ReturnType<typeof even>): Cut[] {
  const what = even(cell.trim()).low, found: Cut[] = [];
  const tries = [what, what.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')];
  for (const w of new Set(tries)) {
    if (!w) continue;
    for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) {
      const end = i + w.length, before = low[i - 1] ?? ' ', after = low[end] ?? ' ', number = /\d/.test(w.at(-1)!);
      if ((LETTER.test(w[0]) && LETTER.test(before)) || (LETTER.test(w.at(-1)!) && LETTER.test(after))) continue;
      if ((number && /[.:]/.test(after) && /\d/.test(low[end + 1] ?? '')) || (/\d/.test(w[0]) && /[.:]/.test(before) && /\d/.test(low[i - 2] ?? ''))) continue;
      found.push([at[i], at[end - 1] + 1]);
    }
    if (found.length) return found;
  }
  const own = even(cell).words.map((x) => x.w);
  if (own.length < 2 || own.length > 8) return found;
  for (let i = 0; i < words.length; i++) {
    if (!own.includes(words[i].w)) continue;
    const need = [...own];
    let end = i;
    for (; end < words.length && end < i + own.length + BETWEEN && need.length; end++) { const k = need.indexOf(words[end].w); if (k >= 0) need.splice(k, 1); }
    if (!need.length) found.push([at[words[i].from], at[words[end - 1].to - 1] + 1]);
  }
  return found;
}

const apart = (a: Cut, b: Cut) => Math.max(0, a[0] - b[1], b[0] - a[1]);
/**
 * Where each cell was cut from. Null when its words don't stand in the text together, which is worth a look. A word that is there
 * more than once: the one closest to the rest of its row, and not one an earlier row has.
 */
export function cuts(text: string, rows: readonly (readonly string[])[]): (Cut | null)[][] {
  const flat = even(text), taken = rows[0]?.map(() => new Set<number>()) ?? [];
  let last = 0;
  return rows.map((row) => {
    const places = row.map((c) => all(c, flat)), first = places.reduce((best, p, i) => (p.length && (best < 0 || p.length < places[best].length) ? i : best), -1);
    if (first < 0) return row.map(() => null);
    let least = Infinity, picked: (Cut | null)[] = [];
    for (const anchor of places[first].slice(0, 60)) {
      let far = anchor[0] < last ? 40 : 0;
      const pick = places.map((p, i) => {
        const near = (c: Cut) => apart(anchor, c) + (taken[i]?.has(c[0]) ? 300 : 0) + (c[0] < last ? 40 : 0);
        const best = i === first ? anchor : p.reduce<Cut | null>((b, c) => (!b || near(c) < near(b) ? c : b), null);
        if (best) far += near(best);
        return best;
      });
      if (far < least) { least = far; picked = pick; }
    }
    picked.forEach((c, i) => { if (c) taken[i]?.add(c[0]); });
    last = Math.min(...picked.filter((c) => c !== null).map((c) => c[0]));
    return picked;
  });
}

/** Without the rows that say again, word for word and from the same place, what an earlier one said. */
export function once(text: string, rows: readonly string[][]): string[][] {
  const places = cuts(text, rows), key = (i: number) => JSON.stringify([rows[i], places[i]]), seen = new Set<string>();
  return rows.filter((r, i) => r.some((c) => c.trim()) && !seen.has(key(i)) && seen.add(key(i)));
}

/**
 * The rows before the first one that was made up. A model that goes on after the last thing in the text takes something it had
 * already and writes a new number next to it: words that aren't there, and none that an earlier row doesn't have.
 */
export function real(text: string, rows: string[][]): string[][] {
  const places = cuts(text, rows), had = rows[0]?.map(() => new Set<number>()) ?? [];
  const end = rows.findIndex((r, i) => {
    const found = places[i], own = found.some((c, j) => c && !had[j]?.has(c[0]));
    found.forEach((c, j) => { if (c) had[j]?.add(c[0]); });
    return !own && found.some(Boolean) && r.some((c, j) => c.trim() && !found[j]);
  });
  return end < 0 ? rows : rows.slice(0, end);
}
/** Whether a part that is still being answered has come to such a row. The one being written isn't looked at yet. */
export function over({ text, said }: Part): boolean {
  const rows = once(text, rowsIn(said).slice(0, -1));
  return real(text, rows).length < rows.length;
}

/** A cell that a spreadsheet would take for a formula stays the words it is. */
const plain = (c: string) => (/^(?:[=@]|[+-](?![\d.]))/.test(c) ? `'${c}` : c);
/** What a spreadsheet takes from the clipboard. */
export const sheet = (columns: readonly string[], rows: readonly (readonly string[])[]) => [columns, ...rows].map((r) => r.map((c) => plain(c.replace(/\s+/g, ' ').trim())).join('\t')).join('\n');
/** The mark in front tells Excel which alphabet it is. */
export const csv = (columns: readonly string[], rows: readonly (readonly string[])[]) => `\uFEFF${[columns, ...rows].map((r) => r.map((c) => { const t = plain(c.trim()); return /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; }).join(',')).join('\r\n')}\r\n`;

const lastOf = (row: readonly (Cut | null)[]) => Math.max(0, ...row.map((c) => c?.[1] ?? 0));
/** The table so far. `live`: the last cell of a part can still be half written, so it has no place yet. */
export function tableOf(parts: readonly Part[], live = false): { cells: string[]; cuts: (Cut | null)[] }[] {
  return parts.flatMap(({ at, text, said, rest }) => {
    const got = rowsIn(said), stop = live && over({ at, text, said }), rows = live && !stop ? got.filter((r) => r.length) : real(text, once(text, got)), half = live && !stop && !said.endsWith(']') ? rows.length - 1 : -1;
    const places = cuts(text, half < 0 ? rows : rows.map((r, k) => (k === half ? r.map((c, j) => (j === r.length - 1 ? '' : c)) : r)));
    return rows.map((cells, k) => ({ cells, cuts: places[k].map((c) => c && ([c[0] + at, c[1] + at] as const)) }))
      // Asked about what may be only a goodbye, it makes something up: a row from there needs two cells that stand in it.
      .filter((r) => !rest || r.cuts.filter(Boolean).length >= Math.min(2, r.cells.length));
  });
}
/** A small model sometimes stops after the first thing. What comes after its last row, when that looks like there is more in it. */
export function restOf({ at, text, said }: Part): Part | null {
  const rows = real(text, once(text, rowsIn(said))), end = Math.max(0, ...cuts(text, rows).map(lastOf));
  if (!rows.length || !end) return null;
  const left = text.slice(end), from = end + (/^[^,.;:!?\n]*[,.;:!?\n]+\s*/.exec(left)?.[0].length ?? 0), more = text.slice(from);
  return more.trim().length >= 24 && /\d|\s\p{Lu}/u.test(more) ? { ...part(at + from, more), rest: true } : null;
}

/** Parts out at once, so that whoever else is asking hardly notices, and how often one is asked about what it left out. */
const AT_ONCE = 3, AGAIN = 2;
/** Has every part answered. `ask` writes what the model says into the part's `said`, and may stop listening when it is `over`. Parts that turn up on the way go where they stand in the text. */
export async function askAll(parts: Part[], ask: (part: Part) => Promise<void>): Promise<void> {
  const first = [...parts];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let i = next++; i < first.length; i = next++) {
      await ask(first[i]);
      let more = restOf(first[i]);
      for (let k = 0; more && k < AGAIN; k++) {
        parts.push(more); parts.sort((a, b) => a.at - b.at);
        await ask(more);
        more = restOf(more);
      }
    }
  }));
}
