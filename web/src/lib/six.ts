// The 600 experts GLM-5.2 asked for one word, answered again by the browsers of whoever comes by. The floor hands them out
// and compares the fingerprints of the answers (node/src/real/crowd.ts); real.ts reads and checks the expert itself.
import { FLOOR } from './floor.ts';
import { GlmSeats, type GlmShape } from './glmTab.ts';

export const GLM52: GlmShape = { name: 'GLM-5.2', hidden: 6144, inter: 2048, first: 3, layers: 75, experts: 256 };
export const TOP = 8, OF = GLM52.layers * TOP;

/** Null while nobody has answered it, '' when whoever did left no initials. */
export type Cell = string | null;
/** `experts`: which of its layer's 256 each one is, once the floor said so. */
export type Board = { cells: Cell[]; done: number; busy: Set<number>; experts: Uint8Array | null };
/** `at`: its place among the 600, layer after layer. `asked`: what GLM-5.2 sent it, base64. */
export type Given = { id: string; at: number; layer: number; expert: number; seat: number; asked: string };

export const cellsOf = (s: string): Cell[] => (s.match(/[^]{3}/g) ?? []).map((c) => (c === '   ' ? null : c === '---' ? '' : c));
export const EMPTY: Board = { cells: Array<Cell>(OF).fill(null), done: 0, busy: new Set(), experts: null };
/** The layer the word is at: the first one that still has an expert without an answer. Null once all are in. */
export const layerOf = (cells: readonly Cell[]): number | null => { const at = cells.indexOf(null); return at < 0 ? null : GLM52.first + Math.floor(at / TOP); };
/** The place among the 600 of whoever sent the link, from `?after=17`. */
export const after = (query: string): number | null => { const v = new URLSearchParams(query).get('after'); return v && /^\d{1,3}$/.test(v) && Number(v) < OF ? Number(v) : null; };
/** Three letters or digits, as an arcade game takes them. */
export const typed = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);

export async function board(): Promise<Board | null> {
  const b = await fetch(`${FLOOR}/v1/600`).then((r) => (r.ok ? (r.json() as Promise<{ cells?: string; done: number; busy: number[]; experts: string }>) : null)).catch(() => null), cells = cellsOf(b?.cells ?? '');
  return b && cells.length === OF ? { cells, done: b.done, busy: new Set(b.busy), experts: Uint8Array.from(atob(b.experts), (c) => c.charCodeAt(0)) } : null;
}
async function tell<T>(what: 'take' | 'done' | 'sign', body: unknown): Promise<T | null> {
  const r = await fetch(`${FLOOR}/v1/600/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return r?.ok ? (r.json() as Promise<T>) : null;
}
/** `test`: one of our own checks. It is handed an expert like anybody and leaves nothing on the board. */
export const take = (test: boolean) => tell<Given>('take', { test });
/** `first`: nobody had answered it before. */
export const finish = (id: string, print: string) => tell<{ same: boolean; first: boolean; done: number }>('done', { id, print });
export const sign = (id: string, name: string) => tell<{ ok: boolean; name: string | null }>('sign', { id, name });

/** Works the question out with an expert that was checked against its fingerprint. `print`: the first eight bytes of the SHA-256 of the answer. */
export async function solve(seat: number, blob: Uint8Array, asked: string): Promise<{ print: string; ms: number; bytes: number }> {
  const held = new GlmSeats(GLM52), x = Uint8Array.from(atob(asked), (c) => c.charCodeAt(0));
  held.sit(seat, blob);
  const from = performance.now(), out = held.answer([seat], x), ms = performance.now() - from;
  if (!out) throw new Error('that is not a question GLM-5.2 asks');
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', out));
  return { print: Array.from(h.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join(''), ms, bytes: out.length };
}
