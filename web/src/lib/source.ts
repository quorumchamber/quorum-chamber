// Where a line of a project's documents stands in its files. The model reads prose made out of them (readme.ts); whoever checks an
// answer wants the file, and the line in it.
import { isLicense, licenseOf, prose } from './readme.ts';

export type Files = ReadonlyMap<string, string>;
export type Place = { path: string; /** Its first and last line there. Null when it is the file as a whole. */ lines: [number, number] | null };

/** Letters and digits only, with the place of each in the text it came from. */
function bare(t: string): { text: string; at: number[] } {
  let text = ''; const at: number[] = [];
  for (const m of t.matchAll(/[\p{L}\p{N}]/gu)) { const c = m[0].toLowerCase(); text += c; for (let i = 0; i < c.length; i++) at.push(m.index); }
  return { text, at };
}
const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Looks a line up in the text of one file: by as many of its words in a row as stand there, since a link or a note may stand between them. */
function inside(line: string[], source: string): [number, number] | null {
  const { text, at } = bare(source), row = (i: number) => { let n = 1; for (let k = source.indexOf('\n'); k >= 0 && k < at[i]; k = source.indexOf('\n', k + 1)) n++; return n; };
  for (const many of [line.length, 12, 8, 6, 5, 4]) {
    if (many > line.length || (many < 4 && many < line.length)) continue;
    for (let i = 0; i + many <= line.length; i++) {
      const piece = line.slice(i, i + many).join(''); if (piece.length < 12 && many < line.length) continue;
      let from = text.indexOf(piece); if (from < 0) continue;
      let to = from + piece.length - 1;
      // From there both ways as far as its other words go, without wandering off into the rest of the file.
      for (const w of line.slice(0, i).reverse()) { const last = text.lastIndexOf(w, from - w.length); if (last < 0 || from < w.length || from - last > 160) continue; from = last; }
      for (const w of line.slice(i + many)) { const next = text.indexOf(w, to + 1); if (next < 0 || next - to > 160) continue; to = next + w.length - 1; }
      return [row(from), row(to)];
    }
  }
  return null;
}

/** What the files read as, worked out once. */
const made = new WeakMap<Files, Map<string, string>>();
/** The file and the lines it comes from. Null when it can't be told. */
export function placeOf(line: string, files: Files): Place | null {
  // Which license it is, is a sentence of ours (readme.ts) and stands in no file.
  if (/^This project (?:is under|comes with) /.test(line)) { const one = [...files].find(([p, t]) => { const is = isLicense(p) && licenseOf(t); return is && line.includes(is); }); return one ? { path: one[0], lines: null } : null; }
  const says = words(line.replace(/^=== | ===$/g, '')); if (!says.length) return null;
  let read = made.get(files); if (!read) made.set(files, read = new Map([...files].map(([p, t]) => [p, prose(t)])));
  const all = [...files], has = all.filter(([p]) => read.get(p)!.includes(line));
  for (const [path, source] of has.length ? has : all) { const lines = inside(says, source); if (lines) return { path, lines }; }
  return null;
}

/** That place on GitHub. The plain view, because a rendered page has no lines to go to. */
export const onGitHub = (repo: string, { path, lines }: Place) => `https://github.com/${repo}/blob/HEAD/${path.split('/').map(encodeURIComponent).join('/')}${lines ? `?plain=1#L${lines[0]}${lines[1] > lines[0] ? `-L${lines[1]}` : ''}` : ''}`;

// The files behind the projects brought to the live chamber, in this tab's memory only, found again by the text made of them.
type Kept = { text: string; repo: string | null; files: Files };
const kept: Kept[] = [];
export function keepFiles(k: Kept) { if (kept.unshift(k) > 4) kept.pop(); }
/** Where a line of a page comes from, if it was a project's. */
export function whence(text: string, line: string): (Place & { url: string | null }) | null {
  const k = kept.find((x) => x.text === text), place = k && placeOf(line, k.files);
  return place ? { ...place, url: k.repo ? onGitHub(k.repo, place) : null } : null;
}
