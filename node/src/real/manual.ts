// A manual page, sent from a terminal to be asked about:
//   how() { local IFS=+; man $1 | col -bx | curl -sT - "https://quorumchamber.com/ask/$*"; }
//   how tar extract into another folder
// The model only picks which entry of the manual it is, and what comes back is that entry. It was let write the command first:
// asked how rsync deletes files that are gone from the source, it added the option that deletes the source.
import { plain, wrap } from './term.ts';

export type Entry = { /** The options it is about, or nothing for a paragraph. */ head: string; text: string; section: string };
export type Manual = { name: string; /** The `1` in tar(1), or `help`: what `docker run --help` printed, sent as docker:run(help) by src/how.ts. */ part: string; entries: Entry[]; words: number; does: string };

const TOP = /^\s*([\w.+:@-]+)\((\d\w{0,4}|help)\)(?:\s.*)?$/;
const indent = (l: string) => l.length - l.trimStart().length;

/** What was sent, if it is a manual page: its first line names it, and it has a NAME of its own. */
export function manualOf(text: string): Manual | null {
  // Linux prints a hyphen of its own, also where it breaks a word at the end of a line.
  const all = text.replace(/\r/g, '').replace(/.\x08/g, '').replace(/\u2010\n +/g, '').replace(/[\u2010\u2011\u2212]/g, '-').replace(/\x1b\[[\d;]*m/g, '').replace(/\t/g, '        ').split('\n'), first = all.findIndex((l) => l.trim());
  const top = TOP.exec(all[first] ?? '');
  if (!top || !all.slice(first, first + 12).some((l) => /^NAME\b/.test(l))) return null;
  const entries: Entry[] = [], sections: { name: string; lines: string[] }[] = [];
  for (const l of all.slice(first + 1)) {
    if (/^[A-Z][^a-z]{2,}$/.test(l.trimEnd()) || /^[A-Z][A-Za-z ]{2,40}$/.test(l.trimEnd())) sections.push({ name: l.trim(), lines: [] });
    else if (!TOP.test(l) || indent(l)) sections.at(-1)?.lines.push(l);
  }
  for (const { name, lines } of sections) {
    // Options stand in one column, and a heading over some of them may stand further out.
    const at = new Map<number, number>();
    for (const l of lines) if (/^\s*-{1,2}[\w?@%,.#]/.test(l)) at.set(indent(l), (at.get(indent(l)) ?? 0) + 1);
    const [column, times] = [...at].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0] ?? [0, 0], base = times > 2 ? column : Math.min(...lines.filter((l) => l.trim()).map(indent));
    let on: { head: string[]; body: string[] } | null = null;
    const over = () => { if (on && (on.head.length || on.body.length)) entries.push({ head: on.head.join(', '), text: on.body.join(' ').replace(/\s+/g, ' ').trim(), section: name }); on = null; };
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      const next = lines.slice(i + 1).find((x) => x.trim()), blank = !lines[i - 1]?.trim();
      if (indent(l) > base) { on ??= { head: [], body: [] }; on.body.push(l.trim()); return; }
      // An option on the same line as what it does, or over it.
      const beside = /^(-\S*(?: ?[<[]?\w[\w>\]=|-]*)?)\s{2,}(\S.*)$/.exec(l.trim());
      const heads = l.trim().startsWith('-') || (next !== undefined && indent(next) > base && l.trim().length < 70);
      if (on && !on.body.length && on.head.length && heads) { on.head.push(l.trim()); return; }
      if (heads || blank || on?.head.length) over();
      on ??= { head: [], body: [] };
      if (beside) { on.head.push(beside[1]); on.body.push(beside[2]); }
      else (heads ? on.head : on.body).push(l.trim());
    });
    over();
  }
  const does = entries.find((e) => /^NAME$/i.test(e.section))?.text ?? '';
  return { name: top[1].toLowerCase(), part: top[2], entries: entries.filter((e) => !/^(NAME|SEE ALSO|AUTHORS?|HISTORY|STANDARDS|BUGS|COPYRIGHT|REPORTING BUGS|GIT)$/i.test(e.section)), words: text.split(/\s+/).filter(Boolean).length, does };
}

/** An option, or in a manual such as git-stash(1) a command of its own. */
const isOption = (m: Manual, e: Entry) => (/^-{1,2}[\w?#@%]/.test(e.head) || (/^[a-z]/.test(e.head) && (m.name.includes('-') || /COMMANDS/i.test(e.section)) && !/^\S*\.\S|:$/.test(e.head))) && !/^(SYNOPSIS|EXAMPLES?|ENVIRONMENT|EXIT|FILES|CONFIGURATION)\b/i.test(e.section) && e.text.length > 0;
/** What an entry goes by: `-C` of `-C directory, --cd directory`. */
const nameOf = (e: Entry) => e.head.split(/, | |=|\[/)[0];
/**
 * What the model may say, one for each entry. Among many options that have a long name only it likes the few short ones too much,
 * so there all of them go by the long one they have. In grep(1), where nearly all have a short one, that made it worse.
 */
function namesOf(near: readonly Entry[]): string[] {
  const short = near.map(nameOf);
  if (short.filter((n) => n.startsWith('--')).length <= near.length / 2) return short;
  const long = near.map((e, i) => e.head.split(', ').map((h) => h.split(/ |=|\[/)[0]).find((h) => h.startsWith('--')) ?? short[i]);
  return new Set(long).size === long.length ? long : short;
}

const DULL = new Set('a an and are as at be by can do does for from how i if in into is it its me my of on one or that the them then this to up use using want what when where which with you your get make command option file files'.split(' '));
/** Words people say, and the ones a manual has for them. */
const SAID: Record<string, string> = {
  folder: 'directory', folders: 'directory', delete: 'remove', deleted: 'remove', erase: 'remove', bigger: 'larger size', big: 'size large', smaller: 'less size', newest: 'recently modified time sort', oldest: 'modification time sort reverse', latest: 'recently modified time', changed: 'modified modification', human: 'human-readable', people: 'human', readable: 'human', hidden: 'dot all', skip: 'exclude ignore', leave: 'exclude', without: 'exclude', uppercase: 'case', lowercase: 'case', upper: 'case', lower: 'case', several: 'parallel maxprocs', once: 'parallel simultaneously', parallel: 'maxprocs', undo: 'abort', cancel: 'abort', stop: 'abort', quit: 'abort', duplicates: 'unique repeated', replaced: 'renamed rotated', numbers: 'numeric', number: 'numeric line', everything: 'recursive all', every: 'recursive all', inside: 'recursive', names: 'filenames name', headers: 'header head', redirect: 'location redirects', redirects: 'location', password: 'encrypt password', symbolic: 'symlink symbolic', symlink: 'symbolic', shortcut: 'symbolic', total: 'summarize total', around: 'context', near: 'context', recursive: 'recursively', pretend: 'dry-run', test: 'dry-run', happen: 'dry-run would', doing: 'dry-run', watch: 'follow', key: 'identity', port: 'port',
  network: 'offline network', internet: 'offline network', crash: 'restart exit failure', crashed: 'previous restart exit', processor: 'cpu cpus', processors: 'cpu cpus', cores: 'cpu cpus jobs', core: 'cpu cpus', machine: 'target platform host', staged: 'cached index', changes: 'patch diff', ports: 'publish port', background: 'detach detached background', try: 'dry-run simulate', trying: 'dry-run simulate', quiet: 'quiet silent', silent: 'quiet silent', follow: 'follow location', lines: 'context lines', stopped: 'all exited', everywhere: 'global all', global: 'global', computer: 'global system', submodules: 'recurse-submodules recursive', production: 'prod omit', development: 'dev', optimized: 'release optimize', fast: 'release optimize', force: 'force',
};
const stem = (w: string) => w.toLowerCase().replace(/(?:ies)$/, 'y').replace(/(?:ations?|ing|ed|es|s)$/, '');
const stems = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}-]+/u).flatMap((w) => [w, ...(w.replace(/^-+/, '').includes('-') ? w.split('-') : [])]).map((w) => w.replace(/^-+|-+$/g, '')).filter((w) => w.length > 1 && !DULL.has(w)).map(stem);

/** The options that have the words of the question, or the manual's words for them, the best first. */
export function closest(m: Manual, q: string, most = 20): Entry[] {
  const asked = new Map<string, number>();
  for (const w of q.toLowerCase().split(/[^\p{L}\p{N}-]+/u)) {
    if (!w || w === m.name) continue;
    if (!DULL.has(w)) for (const s of stems(w)) asked.set(s, 1);
    for (const s of stems(SAID[w] ?? '')) if (!asked.has(s)) asked.set(s, 0.8);
  }
  const bags = m.entries.filter((e) => isOption(m, e)).map((e) => ({ e, head: new Set(stems(e.head)), text: stems(e.text) })), mean = bags.reduce((n, b) => n + b.text.length, 0) / bags.length || 1;
  const has = new Map([...asked.keys()].map((s) => [s, bags.filter((b) => b.head.has(s) || b.text.includes(s)).length]));
  const scored = bags.map(({ e, head, text }, i) => {
    let score = 0;
    for (const [s, w] of asked) {
      const n = text.reduce((k, t) => k + (t === s ? 1 : 0), 0) + (head.has(s) ? 2 : 0);
      if (n) score += w * Math.log(1 + (bags.length - has.get(s)! + 0.5) / (has.get(s)! + 0.5)) * (n * 2.2) / (n + 1.2 * (0.4 + (0.6 * text.length) / mean));
    }
    return { e, score, i };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
  const names = new Set<string>();
  // A short manual is given whole: the word somebody looks for may not be in it.
  return [...scored.map((s) => s.e), ...bags.map((b) => b.e)].filter((e) => !names.has(nameOf(e)) && names.add(nameOf(e))).slice(0, most);
}

const short = (s: string, most: number) => { if (s.length <= most) return s; const at = s.lastIndexOf('. ', most); return at > most / 3 ? s.slice(0, at + 1) : `${s.slice(0, s.lastIndexOf(' ', most))} …`; };

/** Letters of each option the model sees: enough to tell what it is for. */
const AT_A_GLANCE = 75;
/** What the model is asked, and the form that lets it answer with nothing but the name of one of them. */
export function manualAsk(m: Manual, q: string, near: readonly Entry[]) {
  const names = namesOf(near);
  const list = near.map((e, i) => { const long = e.head.split(', ').slice(1).find((h) => h.startsWith('--') && !h.startsWith(names[i])); return `${names[i]}: ${long ? `${long}. ` : ''}${e.text.slice(0, AT_A_GLANCE).replace(/\s\S*$/, '')}`; });
  return { content: `Options of ${m.name}:\n\n${list.join('\n')}\n\nWhich option is for this: ${q}?`, form: { type: 'object', properties: { option: { enum: names } } } };
}

/** The entry it picked. */
export function pickedIn(near: readonly Entry[], said: string): Entry | null {
  try { const { option } = JSON.parse(said) as { option: string }; return near[namesOf(near).indexOf(option)] ?? null; } catch { return null; }
}

/** The question as it is typed behind `how`: the manual's own name stands in front of it. */
export const taskIn = (m: Manual, q: string) => {
  const names = [m.name, m.name.replace(/[-:]/g, ' ')];
  let t = q.trim().replace(/[?.!]+$/, '').replace(/^how\s+(?=\S)/i, '');
  for (const name of names) if (t.toLowerCase().startsWith(`${name} `)) t = t.slice(name.length + 1);
  return t.replace(/^(?:how )?(?:(?:do|can|would) (?:i|you)|to)\s+(?=\S)/i, '').trim();
};

const shown = (e: Entry, most: number) => [...wrap(plain(e.head), 76), ...wrap(plain(short(e.text, most)), 70).map((l) => `    ${l}`), ''];
/** The answer on a terminal. `near[0]` had the most of the question's words, so where the model picked another one it is shown too. */
export function manualSays(m: Manual, near: readonly Entry[], pick: Entry, ms: number): string {
  const other = near[0] !== pick ? near[0] : near[1], help = m.part === 'help', typed = help ? m.name.replace(':', ' ') : /^(?:git|npm)-/.test(m.name) ? m.name.replace('-', ' ') : m.name;
  const out = ['', `${typed} ${pick.head.split(', ')[0]}`, '', ...shown(pick, 420), ...(other ? ['Also close:', '', ...shown(other, 200)] : [])];
  const words = m.words.toLocaleString('en-US');
  out.push(...wrap(`${help ? `That is what ${typed} --help says on your computer. A small open model picked it out of ${words} words.` : `Those are your manual’s own words. A small open model picked them out of ${words} in ${m.name}(${m.part}).`} ${(ms / 1000).toFixed(1)} s`, 76), '');
  return out.map((l) => (l ? `  ${l}` : l)).join('\n') + '\n';
}
