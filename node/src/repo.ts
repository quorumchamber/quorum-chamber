// `quorum repo` in a folder of code: how long it is in GLM-5.2's own tokens, next to what GLM-5.2 can have in front of it at once.
// The counting happens here and nothing of the code is sent. With a question, `quorum repo "how do I build it"`, its README and docs go to the live demo.
import { execFile } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { askLive } from './asking.ts';
import { HOME_DIR, TYPED as CLI } from './brand.ts';
import { docs, told } from './read/readme.ts';
import { CALLS, filled, isText, leftOut, parts, repoOf, verdict, WHOLE, type Entry, type Part } from './read/repo.ts';
import { Words } from './read/words.ts';

/** GLM's own list of pieces, 0.7 MB, read once and kept. */
const LIST = process.env.QUORUM_WORDS ?? 'https://quorumchamber.com/glm.words', PIECES = 154_820;
/** More files than this is a disk, not a project. */
const MOST_FILES = 60_000;

const opened = (packed: Buffer) => { const w = new Words(new Uint8Array(gunzipSync(packed))); if (w.size !== PIECES) throw new Error('not the whole list'); return w; };
async function words(): Promise<Words> {
  const kept = join(HOME_DIR, 'glm.words');
  try { return opened(readFileSync(kept)); } catch { /* not here yet, or cut short */ }
  const sorry = new Error('GLM-5.2’s list of tokens, 0.7 MB, can’t be read from quorumchamber.com right now');
  const packed = /^https?:/.test(LIST) ? await fetch(LIST, { signal: AbortSignal.timeout(60_000) }).then(async (r) => { if (!r.ok) throw sorry; return Buffer.from(await r.arrayBuffer()); }).catch(() => { throw sorry; }) : readFileSync(LIST);
  let w: Words; try { w = opened(packed); } catch { throw sorry; }
  try { mkdirSync(dirname(kept), { recursive: true }); writeFileSync(kept, packed); } catch { /* read again next time */ }
  return w;
}

/** What git says belongs to a folder: what it keeps, and what is new and not ignored. Null where there is no git to ask. */
const tracked = (dir: string) => new Promise<string[] | null>((done) => {
  execFile('git', ['-C', dir, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 1 << 28, timeout: 60_000, encoding: 'utf8' }, (e, out) => done(e ? null : [...new Set(out.split('\0').filter(Boolean))]));
});
function walk(dir: string, path = '', out: string[] = []): string[] {
  for (const x of readdirSync(join(dir, path), { withFileTypes: true })) {
    if (x.isFile()) out.push(path + x.name); else if (x.isDirectory() && !filled(x.name)) try { walk(dir, `${path}${x.name}/`, out); } catch (e) { if (e instanceof TooMany) throw e; }
    if (out.length > MOST_FILES) throw new TooMany(`more than ${n(MOST_FILES)} files in there. Name one project: ${CLI} repo path/to/it`);
  }
  return out;
}
class TooMany extends Error {}

export async function filesOf(dir: string): Promise<Entry[]> {
  let paths = await tracked(dir);
  if (!paths?.length) {
    if (dir === homedir() || dirname(dir) === dir) throw new Error(`this isn’t a project’s folder. Go into one, or name it: ${CLI} repo path/to/it`);
    paths = walk(dir);
  }
  return paths.flatMap((path) => { try { const s = lstatSync(join(dir, path)); return s.isFile() ? [{ path, size: s.size }] : []; } catch { return []; } });
}

export type Counted = { counted: [path: string, tokens: number][]; left: number };
export async function count(dir: string, files: Entry[], w: Words, tell: (done: number, of: number) => void = () => {}): Promise<Counted> {
  const counted: [string, number][] = [], keep = files.filter((f) => !leftOut(f.path, f.size)); let left = files.length - keep.length, since = performance.now();
  for (const [i, f] of keep.entries()) {
    let b: Buffer; try { b = readFileSync(join(dir, f.path)); } catch { left++; continue; }
    if (isText(b)) counted.push([f.path, w.count(b.toString('utf8'))]); else left++;
    if (performance.now() - since > 120) { tell(i + 1, keep.length); await new Promise((r) => setImmediate(r)); since = performance.now(); }
  }
  return { counted, left };
}

const n = (x: number) => Math.round(x).toLocaleString('en-US'), dim = (s: string) => `\x1b[38;5;245m${s}\x1b[0m`, strong = (s: string) => `\x1b[1m${s}\x1b[0m`, tint = (c: number, s: string) => `\x1b[38;5;${c}m${s}\x1b[0m`;
const many = (x: number) => (x < 1e6 ? n(x) : x < 1e9 ? `${n(x / 1e6)} million` : `${(x / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })} billion`);
/** A shade for each folder, all of them to be told apart on a dark window and on a white one, and one for what is empty or out of reach. */
const SHADES = [208, 35, 133, 32, 167, 37, 130, 97], AWAY = 240, ROWS = 12;

/** What GLM-5.2 can have in front of it at once as a block of dots, a folder after the other. A project that is longer is drawn whole, and only what would fit is in color. */
export function drawn(list: Part[], cols: number): string[] {
  const all = list.reduce((a, p) => a + p.tokens, 0), cells = cols * ROWS, one = Math.max(all, WHOLE) / cells; let sum = 0;
  const ends = list.map((p) => (sum += p.tokens) / one), lit = Math.min(all, WHOLE) / one;
  return Array.from({ length: ROWS }, (_, r) => {
    let line = '', was = -1;
    for (let c = 0; c < cols; c++) {
      const at = r * cols + c, who = ends.findIndex((e) => at + 0.5 < e), on = who >= 0 && at + 0.5 < lit, shade = on ? SHADES[who % SHADES.length] : AWAY;
      if (shade !== was) line += `\x1b[38;5;${was = shade}m`;
      line += who >= 0 ? '⣿' : '⠐';
    }
    return `  ${line}\x1b[0m`;
  });
}

/** `cols`: how wide the picture may be. 0 is for a file or another program, which get the words alone. */
export function repoSays(name: string, { counted, left }: Counted, cols = 72): string {
  const all = counted.reduce((a, [, t]) => a + t, 0), list = parts(counted), wide = Math.max(...list.map((p) => p.name.length)), fits = all <= WHOLE, digits = n(list[0].tokens).length;
  const part = (x: number) => { const p = (100 * x) / Math.max(all, WHOLE); return p >= 9.95 ? `${Math.round(p)}%` : p >= 0.05 ? `${p.toFixed(1)}%` : 'under 0.1%'; };
  const says = ['', ...(cols ? [...drawn(list, cols), ''] : []),
    `  ${strong(`${name} is ${n(all)} tokens. ${verdict(all).replace(/^(?:No|Not quite)\. /, '')}`)}`, '',
    ...list.map((p, i) => `  ${tint(SHADES[i % SHADES.length], '■')} ${p.name.padEnd(wide)}  ${n(p.tokens).padStart(digits)}  ${dim(part(p.tokens))}`), '',
    ...[`${!cols ? '' : fits ? 'The block is as much as ' : 'The colored part is as much as '}GLM-5.2 can read ${cols ? 'at once: ' : ''}${n(WHOLE)} tokens${cols ? '' : ' at once'}.`,
      `Reading ${name} once would call its experts ${many(all * CALLS)} times.`,
      `${n(counted.length)} ${counted.length === 1 ? 'file' : 'files'} counted${left ? `, and ${n(left)} left out: pictures, lock files and the like` : ''}.`,
      'All of it was counted on this computer. None of it was sent anywhere.'].map((l) => `  ${dim(l)}`),
    '', `  Ask it something: ${CLI} repo "how do I build it"`, ''].join('\n');
  return cols ? says : says.replace(/\x1b\[[\d;]*m/g, '').trimStart();
}

const isFolder = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
/** `repo`, `repo ../it`, `repo how do I build it`, `repo ../it "how do I build it"`. */
export function asked(said: string[]): { dir: string; question: string } {
  const [first = ''] = said, here = first && isFolder(first), rest = (here ? said.slice(1) : said).join(' ').trim();
  if (!here && said.length === 1 && !/\s/.test(first)) {
    const repo = /[/:]/.test(first) && !/^[.~/]/.test(first) ? repoOf(first) : null;
    throw new Error(repo ? `there is no folder ${first} here. If you mean the one on GitHub, https://quorumchamber.com/repo/#${repo} counts it in your browser` : `there is no folder ${first} here`);
  }
  return { dir: resolve(here ? first : '.'), question: rest };
}

/** Everything behind `quorum repo`. */
export async function repo(said: string[], out: NodeJS.WriteStream = process.stdout): Promise<void> {
  const { dir, question } = asked(said), name = basename(dir) || dir, line = (t: string) => { if (out.isTTY) out.write(`\r\x1b[K${t && `  ${t}`}`); };
  if (question) {
    const files = await filesOf(dir), text = await told(docs(files), async (p) => readFileSync(join(dir, p), 'utf8'));
    if (text.length < 200) throw new Error(`${name} has no README or other documents to answer from`);
    if (out.isTTY) out.write(`\n  asking the live demo, with ${n(text.split(/\s+/).length)} words from the README and docs of ${name}\n`);
    return askLive(question, text, out);
  }
  line('reading GLM-5.2’s list of tokens …');
  try {
    const [w, files] = await Promise.all([words(), filesOf(dir)]), got = await count(dir, files, w, (done, of) => line(`reading ${name}: ${n(done)} of ${n(of)} files …`));
    if (!got.counted.length) throw new Error(`there is no text to count in ${dir}`);
    line('');
    out.write(`${repoSays(name, got, out.isTTY ? Math.max(24, Math.min(72, (out.columns || 80) - 4)) : 0)}\n`);
  } catch (e) { line(''); throw e; }
}
