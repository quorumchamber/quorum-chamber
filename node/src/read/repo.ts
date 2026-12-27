// What of a folder of code counts as text to read, and how the count falls out over its folders. Shared by the page and by the count of well-known projects.

/** How many tokens GLM-5.2 can have in front of it at once (max_position_embeddings in its config.json). */
export const WHOLE = 1_048_576;
/** Experts called for each token it reads: 8 in each of 75 layers. */
export const CALLS = 600;
/** One file longer than this is data, whatever it's called. */
export const LARGEST = 4_000_000;

const LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock', 'poetry.lock', 'uv.lock', 'composer.lock', 'gemfile.lock', 'go.sum']);
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|heic|ico|icns|bmp|tiff?|psd|pdf|docx?|xlsx?|pptx?|zip|t?gz|bz2|xz|zst|7z|rar|jar|war|class|so|dylib|dll|exe|o|a|lib|wasm|bin|mp[34]|m4a|mov|avi|mkv|webm|wav|flac|ogg|ttf|otf|woff2?|eot|pyc|pkl|npy|npz|pt|safetensors|gguf|onnx|parquet|sqlite3?|db|keystore|p12|min\.js|min\.css|map)$/i;
/** Folders that tools fill. Only left out where nothing says which files belong to the project; what git keeps counts. */
const FILLED = new Set(['.git', '.hg', '.svn', 'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.turbo', '.cache', '.venv', 'venv', '__pycache__', '.gradle', '.idea', 'pods', 'coverage']);

export const filled = (folder: string) => FILLED.has(folder.toLowerCase());
export type Why = 'lock' | 'other' | 'large';
/** Why a file isn't counted, or null when it is. */
export function leftOut(path: string, size: number): Why | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return LOCKS.has(name) ? 'lock' : NOT_TEXT.test(name) || !size ? 'other' : size > LARGEST ? 'large' : null;
}
/** Text has no zero bytes in it. */
export const isText = (b: Uint8Array) => !b.subarray(0, 8000).includes(0);

/** owner/name out of what somebody typed: the two words, or any address on GitHub that has them. */
export function repoOf(typed: string): string | null {
  const t = typed.trim().replace(/^git@github\.com:/i, '').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/^\/+/, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/.exec(t); if (!m) return null;
  const name = m[2].replace(/\.git$/i, ''); return !name || name === '.' || name === '..' ? null : `${m[1]}/${name}`;
}

export type Part = { name: string; tokens: number; files: number };
const TOP = 'at the top';
/** The count by folder, the largest first. A folder that holds nearly all of it is opened up. More than `most` go together as the rest. */
export function parts(counted: [path: string, tokens: number][], most = 8): Part[] {
  const under = (base: string) => {
    const by = new Map<string, Part>();
    for (const [path, tokens] of counted) {
      const inside = path.startsWith(base), rest = inside ? path.slice(base.length) : path, cut = rest.indexOf('/'), name = (inside ? base : '') + (cut < 0 ? '' : rest.slice(0, cut)) || TOP;
      const p = by.get(name) ?? { name, tokens: 0, files: 0 }; p.tokens += tokens; p.files++; by.set(name, p);
    }
    return [...by.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  };
  let base = '', list = under(base); const all = counted.reduce((n, [, t]) => n + t, 0);
  for (let deep = 0; deep < 6; deep++) {
    const first = list[0]; if (!first || first.name === TOP || first.name === base || first.tokens < all * 0.85 || !counted.some(([p]) => p.startsWith(`${first.name}/`))) break;
    const next = under(`${first.name}/`); if (next.length <= list.length && next.length < 3) break;
    base = `${first.name}/`; list = next;
  }
  list = list.map((p) => (p.name === base && base ? { ...p, name: base.slice(0, -1) } : p));
  if (list.length <= most) return list;
  const rest = list.slice(most - 1); return [...list.slice(0, most - 1), { name: 'the rest', tokens: rest.reduce((n, p) => n + p.tokens, 0), files: rest.reduce((n, p) => n + p.files, 0) }];
}

const kind = (path: string) => { const n = path.slice(path.lastIndexOf('/') + 1), d = n.lastIndexOf('.'); return d > 0 ? n.slice(d + 1).toLowerCase() : ''; };
export type Entry = { path: string; size: number };
/** How much of one file is read when not all of them are: a giant file would take the place of a hundred others. */
export const EACH = 60_000;
/** Which files to read when there are too many to read them all: the giants, each for itself, and of every kind of the others as much as its share of the bytes, spread over the whole list. */
export function some(files: Entry[], whole = 450, bytes = 5e6, most = 250): { pick: Entry[]; each: number } {
  const weight = (l: Entry[]) => l.reduce((n, f) => n + f.size, 0), all = weight(files); if (files.length <= whole && all <= bytes) return { pick: files, each: Infinity };
  const giants = files.filter((f) => f.size > EACH).sort((a, b) => b.size - a.size).slice(0, Math.floor(most * 0.4)), rest = files.filter((f) => f.size <= EACH), heavy = weight(rest), out = [...giants];
  const by = new Map<string, Entry[]>(); for (const f of rest) { const k = kind(f.path); (by.get(k) ?? by.set(k, []).get(k)!).push(f); }
  const left = most - giants.length;
  for (const list of [...by.values()].sort((a, b) => weight(b) - weight(a))) {
    if (out.length >= most) break;
    // One file for every so many bytes, so a long file is as likely to be read as the short ones that weigh the same.
    const mine = weight(list), want = Math.min(list.length, most - out.length, Math.max(1, Math.round((left * mine) / heavy))), step = mine / want; let past = 0, next = step / 2;
    for (const f of list) { past += f.size; if (past >= next && out.length < most) { out.push(f); while (next <= past) next += step; } }
  }
  return { pick: out, each: EACH };
}
/** Tokens for every file, from the bytes a token took in the parts of its kind that were read. `read`: tokens and how many bytes they were counted in. */
export function guessed(files: Entry[], read: Map<string, [tokens: number, bytes: number]>): [path: string, tokens: number][] {
  const sums = () => ({ by: new Map<string, [number, number]>(), all: [0, 0] as [number, number] }), giant = sums(), other = sums();
  for (const f of files) { const r = read.get(f.path); if (!r) continue; const to = f.size > EACH ? giant : other, k = to.by.get(kind(f.path)) ?? to.by.set(kind(f.path), [0, 0]).get(kind(f.path))!; k[0] += r[0]; k[1] += r[1]; to.all[0] += r[0]; to.all[1] += r[1]; }
  return files.map((f) => {
    const r = read.get(f.path); if (r && r[1] >= f.size) return [f.path, r[0]];
    // A giant goes by its own beginning, a file nobody opened by the others of its kind and about its size.
    const own = f.size > EACH ? [r, giant.by.get(kind(f.path)), other.by.get(kind(f.path))] : [other.by.get(kind(f.path))], [n, b] = own.find((x) => x && x[1] > 20_000) ?? (other.all[1] ? other.all : giant.all);
    return [f.path, b ? (f.size * n) / b : f.size / 3.3];
  });
}

/** 502,154 when every file was read. When not, no more of the number than we can stand behind: 15,000,000. */
export const round = (n: number, exact: boolean) => (exact ? Math.round(n) : Number(n.toPrecision(2))).toLocaleString('en-US');
export const spelled = (n: number, exact: boolean) => exact ? round(n, true) : n >= 995_000 ? `about ${Number((n / 1e6).toPrecision(2)).toLocaleString('en-US')} million` : `about ${round(n, false)}`;
/** How it compares with what GLM-5.2 can read at once. */
export function verdict(tokens: number): string {
  const x = tokens / WHOLE; if (x <= 1) { const free = Math.floor((1 - x) * 100), times = Math.floor(1 / x); return times >= 2 ? `It fits ${times === 2 ? 'twice' : times > 999 ? 'a thousand times over' : `${times} times`}.` : free >= 1 ? `It fits, with ${free}% to spare.` : 'It just fits.'; }
  return x < 1.1 ? 'Not quite. It’s a little too long.' : `No. It’s ${x < 10 ? x.toFixed(1) : Math.round(x).toLocaleString('en-US')} times too long.`;
}
