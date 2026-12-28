// Counts a folder of code in GLM-5.2's tokens, in the browser: from GitHub, or from a folder on this computer. Nothing of it is sent anywhere.
import { docs, told } from './readme';
import { guessed, isText, filled, leftOut, some, type Entry, type Why } from './repo';
import type { Files } from './source';
import { Words } from './words';

let list: Promise<Words> | null = null;
/** GLM's 154,820 pieces, 0.7 MB, once a visit. */
export const words = () => list ??= (async () => {
  const r = await fetch('/glm.words'); if (!r.ok || !r.body) throw new Error('list');
  return new Words(new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()));
})().catch((e) => { list = null; throw e; });

export type Count = { counted: [path: string, tokens: number][]; exact: boolean; left: Record<Why, number>; files: number; /** What there is to answer questions from, as plain text, and the files it was made of. Empty when it has no documents. */ told: () => Promise<Told> };
export type Told = { text: string; files: Files };
export type Tell = (done: number, of: number) => void;
/** What went wrong, in a word the page has a sentence for. */
export class Sorry extends Error { constructor(readonly why: 'missing' | 'busy' | 'empty' | 'away') { super(why); } }

const breathe = () => new Promise<void>((r) => setTimeout(r));
const sift = (files: Entry[]) => { const left: Record<Why, number> = { lock: 0, other: 0, large: 0 }, keep = files.filter((f) => { const why = leftOut(f.path, f.size); if (why) left[why]++; return !why; }); return { left, keep }; };

const rawOf = (repo: string, path: string) => `https://raw.githubusercontent.com/${repo}/HEAD/${path.split('/').map(encodeURIComponent).join('/')}`;
const telling = (paths: string[], get: (path: string) => Promise<string>) => async (): Promise<Told> => { const files = new Map<string, string>(); return { text: await told(paths, async (p) => { const t = await get(p); files.set(p, t); return t; }), files: new Map(paths.flatMap((p) => { const t = files.get(p); return t === undefined ? [] : [[p, t]]; })) }; };
/** The same for a project whose documents are known. */
export const toldOf = (repo: string, paths: string[]) => telling(paths, async (p) => { const r = await fetch(rawOf(repo, p), { signal: AbortSignal.timeout(12_000) }); if (!r.ok) throw new Error(String(r.status)); return r.text(); });

export async function fromGitHub(repo: string, tell: Tell, stop: AbortSignal): Promise<Count> {
  const known = words();
  const r = await fetch(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`, { signal: stop, headers: { accept: 'application/vnd.github+json' } }).catch((e) => { throw stop.aborted ? e : new Sorry('away'); });
  if (r.status === 404 || r.status === 409 || r.status === 451) throw new Sorry('missing'); if (r.status === 403 || r.status === 429) throw new Sorry('busy'); if (!r.ok) throw new Sorry('away');
  const d = await r.json() as { tree: { path: string; type: string; mode: string; size?: number }[]; truncated: boolean };
  const { left, keep } = sift(d.tree.filter((t) => t.type === 'blob' && t.mode !== '120000').map((t) => ({ path: t.path, size: t.size ?? 0 }))); if (!keep.length) throw new Sorry('empty');
  const { pick, each } = some(keep), read = new Map<string, [number, number]>(), w = await known; let at = 0, done = 0, whole = each === Infinity && !d.truncated;
  tell(0, pick.length);
  const one = async (f: Entry) => {
    const a = await fetch(rawOf(repo, f.path), { signal: stop }); if (!a.ok || !a.body) throw new Error(String(a.status));
    const from = a.body.getReader(), bits: Uint8Array[] = []; let n = 0;
    for (;;) { const { done: end, value } = await from.read(); if (end) break; bits.push(value); n += value.length; if (n >= each) { void from.cancel().catch(() => {}); break; } }
    const b = new Uint8Array(n); let i = 0; for (const x of bits) { b.set(x, i); i += x.length; }
    read.set(f.path, [isText(b) ? w.count(new TextDecoder().decode(b)) : 0, each === Infinity ? Math.max(n, f.size) : n]);
  };
  await Promise.all(Array.from({ length: 16 }, async () => { while (at < pick.length && !stop.aborted) { const f = pick[at++]; await one(f).catch(() => one(f)).catch(() => { whole = false; }); tell(++done, pick.length); } }));
  if (stop.aborted) throw new Error('stopped'); if (read.size < pick.length * 0.5) throw new Sorry('busy');
  return { counted: guessed(keep, read), exact: whole, left, files: keep.length, told: toldOf(repo, docs(keep)) };
}

type Dir = { name: string; values(): AsyncIterable<{ kind: 'file' | 'directory'; name: string; getFile(): Promise<File> } & Dir> };
/** Every file of a folder this browser may look into, without the ones tools fill. */
async function walk(dir: Dir, path = '', out: { path: string; file: File }[] = [], stop?: AbortSignal) {
  for await (const x of dir.values()) { if (stop?.aborted) break; if (x.kind === 'file') out.push({ path: path + x.name, file: await x.getFile() }); else if (!filled(x.name)) await walk(x, `${path}${x.name}/`, out, stop); }
  return out;
}
export const canPick = () => 'showDirectoryPicker' in window;
/** Asks for a folder. Null when the asking was closed again. */
export async function pickFolder(stop: AbortSignal): Promise<{ name: string; files: { path: string; file: File }[] } | null> {
  const dir = await (window as unknown as { showDirectoryPicker(o: object): Promise<Dir> }).showDirectoryPicker({ mode: 'read' }).catch(() => null);
  return dir && { name: dir.name, files: await walk(dir, '', [], stop) };
}
/** The same from an input that takes folders, for browsers without the other way. */
export function listed(files: FileList): { name: string; files: { path: string; file: File }[] } {
  const all = [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file })), root = all[0]?.path.includes('/') ? `${all[0].path.split('/')[0]}/` : '';
  return { name: root.slice(0, -1) || (all.length === 1 ? all[0].path : 'Your files'), files: all.map((f) => ({ ...f, path: f.path.slice(f.path.startsWith(root) ? root.length : 0) })).filter((f) => !f.path.split('/').slice(0, -1).some(filled)) };
}
/** And from a folder let go of on the page. */
export async function dropped(items: DataTransferItemList): Promise<{ name: string; files: { path: string; file: File }[] } | null> {
  type Any = { isFile: boolean; name: string; file(ok: (f: File) => void, no: () => void): void; createReader(): { readEntries(ok: (e: Any[]) => void, no: () => void): void } };
  const tops = [...items].map((i) => i.webkitGetAsEntry() as unknown as Any | null).filter((x) => !!x), files: { path: string; file: File }[] = []; if (!tops.length) return null;
  const into = async (x: Any, path: string): Promise<void> => {
    if (x.isFile) { const file = await new Promise<File | null>((r) => x.file(r, () => r(null))); if (file) files.push({ path: path + x.name, file }); return; }
    if (path && filled(x.name)) return;
    const from = x.createReader(); for (;;) { const some = await new Promise<Any[]>((r) => from.readEntries(r, () => r([]))); if (!some.length) break; for (const y of some) if (y.isFile || !filled(y.name)) await into(y, `${path}${x.name}/`); }
  };
  for (const t of tops) await into(t, '');
  const root = tops.length === 1 && !tops[0].isFile ? `${tops[0].name}/` : ''; return { name: tops.length === 1 ? tops[0].name : 'Your files', files: files.map((f) => ({ ...f, path: f.path.slice(root.length) })) };
}

export async function fromFolder(files: { path: string; file: File }[], tell: Tell, stop: AbortSignal): Promise<Count> {
  const w = await words(), by = new Map(files.map((f) => [f.path, f.file])), { left, keep } = sift(files.map((f) => ({ path: f.path, size: f.file.size }))), counted: [string, number][] = []; let since = performance.now(), done = 0;
  if (!keep.length) throw new Sorry('empty');
  for (const f of keep) {
    const b = new Uint8Array(await by.get(f.path)!.arrayBuffer().catch(() => new ArrayBuffer(0))); if (stop.aborted) throw new Error('stopped');
    if (b.length && isText(b)) counted.push([f.path, w.count(new TextDecoder().decode(b))]); else left.other++;
    done++; if (performance.now() - since > 24) { tell(done, keep.length); await breathe(); since = performance.now(); }
  }
  if (!counted.length) throw new Sorry('empty');
  return { counted, exact: true, left, files: counted.length, told: telling(docs(keep), (p) => by.get(p)!.text()) };
}
