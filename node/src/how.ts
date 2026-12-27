// `quorum how tar extract into another folder`: this computer's own manual of a tool goes to the live demo with the question, and
// the option it is about comes back in the manual's words. A tool without a manual is asked for its --help instead.
import { execFile } from 'node:child_process';
import { CALLER, stopped } from './asking.ts';
import { CLI } from './brand.ts';
import { FLOOR_URL } from './seat/guest.ts';

const WINDOWS = process.platform === 'win32';
/** What a program prints, also when it ends with an error, or null when there is no such program. No shell reads its name, but on Windows, where only one finds npm. */
const printed = (file: string, args: string[]) => new Promise<{ text: string; ok: boolean } | null>((done) => {
  const env = { ...process.env, MANPAGER: 'cat', PAGER: 'cat', AWS_PAGER: '', GIT_PAGER: 'cat', MANWIDTH: '100', NO_COLOR: '1' };
  execFile(file, args, { env, timeout: 15_000, maxBuffer: 1 << 24, shell: WINDOWS }, (e, out, err) => done(e && (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : { text: out.trim() ? out : err, ok: !e })).stdin?.end();
});
const man = async (name: string) => { const p = WINDOWS ? null : await printed('man', [name]); return p?.ok && /\S/.test(p.text) ? p.text : null; };

/** What a program says about its options, written the way a manual has them: each on a line of its own, and under it what it does. */
export function asManual(name: string, help: string): string | null {
  const lines = help.replace(/\r/g, '').replace(/.\x08/g, '').replace(/\x1b\[[\d;]*m/g, '').replace(/\t/g, '        ').split('\n');
  const out: string[] = [], indent = (l: string) => l.length - l.trimStart().length;
  let commands = false, example = false, said = '', at = -1, heads = 0;
  for (const l of lines) {
    const t = l.trim();
    if (!t) continue;
    // "Management Commands:", "FLAGS", "Manage your dependencies:"
    if (/^[A-Z][^.]{2,48}$/.test(t) && (/:$/.test(t) || (!indent(l) && !/[a-z]/.test(t)))) { commands = !/options?|flags|arguments|usage|examples?|environment|alias/i.test(t); example = /examples?\b/i.test(t); at = -1; continue; }
    if (example) continue;
    const beside = /^(\S.*?)(?:\s{2,}|\s+:\s+)(\S.*)$/.exec(t), head = (beside ? beside[1] : t).replace(/--\[no-\]([\w-]+)/, '--$1, --no-$1');
    const starts = /^-{1,2}[\w?#@]/.test(head) || (commands && !!beside && indent(l) > 0 && /^[a-z][\w:-]*(?:, ?[a-z][\w:-]*)*\*?$/.test(head));
    if (starts && (at < 0 || indent(l) < at + 8 || beside)) {
      const section = commands && !head.startsWith('-') ? 'COMMANDS' : 'OPTIONS';
      if (section !== said) out.push(section);
      out.push(`       ${head.replace(/[:*]$/, '')}`); if (beside) out.push(`              ${beside[2]}`);
      out.push(''); said = section; at = indent(l); heads++;
    } else if (at >= 0 && indent(l) > at) { out.pop(); out.push(`              ${t}`, ''); } else at = -1;
  }
  return heads ? `${name.toUpperCase()}(help)\n\nNAME\n       ${name}\n\n${out.join('\n')}` : null;
}
/** npm's manuals have a heading for every setting, without the dashes it is typed with, and its short ones in a list further up. */
export function npmManual(sub: string, page: string): string | null {
  const out: string[] = [], add = (head: string, body: string[]) => out.push(`       ${head}`, ...body.map((l) => `              ${l}`), '');
  let on: { head: string; body: string[] } | null = null, skip = false;
  const over = () => { if (on?.body.length) add(on.head, on.body); on = null; };
  for (const l of page.replace(/.\x08/g, '').split('\n')) {
    const short = /^\s+[•·*o]\s+(-\w, --[\w-]+|--[\w-]+): (\S.*)$/.exec(l), heading = /^ {3}(\S.*)$/.exec(l), t = l.trim();
    if (short) { over(); on = { head: short[1], body: [short[2]] }; } else if (heading) { over(); if (/^[a-z][a-z-]*$/.test(t)) on = { head: `--${t}`, body: [] }; } else if (/^[•·*o]\s+(?:Default|Type):/.test(t)) skip = true;
    else if (!t) { if (on && !on.head.includes(', ') && on.head.startsWith('--') && !skip) continue; skip = false; if (on?.head.includes(', ')) over(); } else if (on && !skip) on.body.push(t);
  }
  over();
  return out.length ? `NPM-${sub.toUpperCase()}(1)\n\nNAME\n       npm-${sub}\n\nOPTIONS\n${out.join('\n')}` : null;
}
/** Whether a help text lists such a command. */
const lists = (help: string, word: string) => new RegExp(`^\\s+(?:[\\w-]+, )*${word}(?:[*,:]|\\s{2,}|$)`, 'm').test(help.replace(/\t/g, '        '));

export type Page = { /** `git rebase` */ name: string; text: string; /** What was asked, without the tool. */ task: string };
/** What this computer has to read about a tool. `git rebase keep merges` finds git-rebase. */
export async function pageOf(words: string[]): Promise<Page> {
  const [tool, second = '', ...more] = words;
  if (!/^\w[\w.+-]*$/.test(tool)) throw new Error(`${tool} is not the name of a tool. Try: ${CLI} how tar extract into another folder`);
  const sub = more.length && /^[a-z][a-z-]*$/.test(second) ? second : '', task = words.slice(1).join(' '), after = more.join(' ');
  const [own, whole] = await Promise.all([sub ? man(`${tool}-${sub}`) : null, man(tool)]);
  if (own) return { name: `${tool} ${sub}`, text: own, task: after };
  if (whole) return { name: tool, text: whole, task };
  // npm keeps its manuals to itself.
  if (tool === 'npm' && sub && !WINDOWS) { const page = await printed('npm', ['help', sub, '--viewer=man']), text = page?.ok && npmManual(sub, page.text); if (text) return { name: `npm ${sub}`, text, task: after }; }
  const help = await printed(tool, ['--help']);
  if (!help || (WINDOWS && !help.ok && !/--?\w/.test(help.text))) throw new Error(`this computer has no manual for ${tool}, and no program of that name to ask`);
  if (sub && lists(help.text, sub)) {
    const less = await printed(tool, [sub, '--help']), text = less && asManual(`${tool}:${sub}`, less.text);
    if (text) return { name: `${tool} ${sub}`, text, task: after };
  }
  const text = asManual(tool, help.text);
  if (!text) throw new Error(`${tool} has no manual here, and its --help lists no options`);
  return { name: tool, text, task };
}

/** Everything behind `quorum how`. Only the manual and the question leave this computer. */
export async function how(words: string[], out: NodeJS.WriteStream = process.stdout): Promise<void> {
  const page = await pageOf(words), n = page.text.split(/\s+/).filter(Boolean).length;
  if (out.isTTY) out.write(`\n  looking through ${n.toLocaleString('en-US')} words about ${page.name} …`);
  const clear = () => { if (out.isTTY) out.write('\r\x1b[K\x1b[1A'); };
  const res = await fetch(`${FLOOR_URL}/ask/${encodeURIComponent(page.task)}`, { method: 'PUT', body: page.text, headers: { 'user-agent': CALLER, 'content-type': 'text/plain' }, signal: AbortSignal.timeout(90_000) })
    .catch(() => { clear(); throw new Error('the live demo cannot be reached right now'); });
  const said = await res.text();
  clear();
  if (!res.ok) throw new Error(stopped(res, said) ?? said.trim());
  out.write(said);
}
