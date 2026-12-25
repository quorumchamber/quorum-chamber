// A conversation several people share by a link (node/src/real/rooms.ts): what the floor says about it, turned into what the
// page shows, and the connection that keeps it up to date.
import { FLOOR, hear } from './floor.ts';
import { hues, wordAt } from './own.ts';

export type Person = { id: number; name: string; seat: number; on: boolean; /** One more, held as well. */ second?: number | null };
export type Turn = { id: number; by: number; name: string; text: string; said: string[]; /** Who colored each token. */ color: (number | null)[]; state: 'line' | 'writing' | 'done' | 'stopped'; note: string; position?: number };
export type RoomView = { you: number; people: Person[]; turns: Turn[] };
export type Work = { id: number; at: number; calls: [k: number, seat: number, x: string][] };
type Says = {
  room: RoomView; people: Person[]; ask: Pick<Turn, 'id' | 'by' | 'name' | 'text'>; line: { id: number; position: number };
  tok: { id: number; at: number; text: string }; did: { by: number; painted: [id: number, at: number][] }; end: { id: number; state: 'done' | 'stopped'; note: string };
};
export type Said = { [K in keyof Says]: { what: K; d: Says[K] } }[keyof Says];

export const NOWHERE: RoomView = { you: 0, people: [], turns: [] };
const on = (v: RoomView, id: number, f: (t: Turn) => Turn): RoomView => ({ ...v, turns: v.turns.map((t) => (t.id === id ? f(t) : t)) });

/** The room after something was said. */
export function next(v: RoomView, e: Said): RoomView {
  if (e.what === 'room') {
    // A floor that was started again knows nothing of what was said before, but this page does.
    const has = new Set(e.d.turns.map((t) => t.id)), old = v.turns.filter((t) => !has.has(t.id)).map((t): Turn => (t.state === 'done' || t.state === 'stopped' ? t : { ...t, state: 'stopped', note: 'the connection broke here; please ask again' }));
    return { ...e.d, turns: [...old, ...e.d.turns].sort((a, b) => a.id - b.id) };
  }
  if (e.what === 'people') return { ...v, people: e.d };
  if (e.what === 'ask') return { ...v, turns: [...v.turns.filter((t) => t.id !== e.d.id), { ...e.d, said: [], color: [], state: 'line', note: '' }] };
  if (e.what === 'line') return on(v, e.d.id, (t) => ({ ...t, position: e.d.position }));
  if (e.what === 'tok') return on(v, e.d.id, (t) => { const said = [...t.said], color = [...t.color]; said[e.d.at] = e.d.text; color[e.d.at] ??= null; return { ...t, said, color, state: 'writing' }; });
  if (e.what === 'did') return e.d.painted.reduce((r, [id, at]) => on(r, id, (t) => ({ ...t, color: t.color.map((c, i) => (i === at ? e.d.by : c)) })), v);
  return on(v, e.d.id, (t) => ({ ...t, state: e.d.state, note: e.d.note }));
}

/** Who each token of an answer belongs to, and how many of its words each of them has. A word has the color of the first of its tokens that has one. */
export function shares({ said, color }: Pick<Turn, 'said' | 'color'>): { by: (number | null)[]; words: number; of: Map<number, number> } {
  const by = hues(said, color), at = wordAt(said), whose = new Map<number, number>(), of = new Map<number, number>();
  at.forEach((w, i) => { if (w >= 0 && by[i] !== null) whose.set(w, by[i]!); });
  for (const id of whose.values()) of.set(id, (of.get(id) ?? 0) + 1);
  return { by, words: Math.max(-1, ...at) + 1, of };
}
/** Words each person has in the whole conversation. */
export function tally(turns: readonly Turn[]): Map<number, number> {
  const all = new Map<number, number>();
  for (const t of turns) for (const [id, n] of shares(t).of) all.set(id, (all.get(id) ?? 0) + n);
  return all;
}

/** The words of an answer, each with the person it belongs to. */
export function wordsOf(t: Pick<Turn, 'said' | 'color'>): { text: string; by: number | null }[] {
  const { by } = shares(t), out: { text: string; by: number | null }[] = [];
  let gap = true;
  t.said.forEach((text, i) => {
    for (const [part] of text.matchAll(/\s+|\S+/g)) {
      if (!/\S/.test(part)) { gap = true; continue; }
      if (gap || !out.length) out.push({ text: '', by: null });
      gap = false;
      const w = out.at(-1)!;
      w.text += part;
      w.by ??= by[i];
    }
  });
  return out;
}

/** One color a person, in the order they came. The ninth has the first one's again and is told apart by a line under the words. */
export const PEOPLE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const colorOf = (id: number) => PEOPLE[(id - 1) % PEOPLE.length];
export const lined = (id: number) => Math.floor((id - 1) / PEOPLE.length) % 2 === 1;

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** Letters and digits nobody can guess. */
export const secret = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => LETTERS[b % LETTERS.length]).join('');
/** The room a link is about, or null. */
export const roomIn = (hash: string) => /^#([a-z0-9]{8,24})$/.exec(hash)?.[1] ?? null;
export const linkTo = (room: string, site = 'https://quorumchamber.com') => `${site}/room/#${room}`;

export async function tell(room: string, what: 'say' | 'lend' | 'did', body: object): Promise<{ ok: boolean; status: number; body: { error?: string; seat?: number | null } }> {
  try {
    const r = await fetch(`${FLOOR}/v1/room/${room}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, body: { error: 'The room can’t be reached. Check the connection and try again.' } };
  }
}

const QUIET_MS = 50_000;
type Hears = { said: (e: Said) => void; work: (w: Work) => void; /** Whether the room can be heard. */ up: (on: boolean) => void; /** It can't be entered. */ shut: (why: string) => void };
/** Stays in a room until `signal` ends, and comes back by itself when the connection breaks. */
export async function stay(room: string, me: string, name: string, hears: Hears, signal: AbortSignal, test = false) {
  let as = 0, wait = 500;
  const is = <K extends keyof Says>(what: K) => (d: Says[K]) => { if (what === 'room') { as = (d as RoomView).you; wait = 500; hears.up(true); } hears.said({ what, d } as Said); };
  const all = { room: is('room'), people: is('people'), ask: is('ask'), line: is('line'), tok: is('tok'), did: is('did'), end: is('end'), work: hears.work };
  while (!signal.aborted) {
    // The floor says something every 20 seconds. When it has been quiet for much longer, a phone has changed networks and nobody told the connection.
    const one = new AbortController(), stop = () => one.abort(), dog = setInterval(() => { if (Date.now() - last > QUIET_MS) stop(); }, 5_000);
    let last = Date.now();
    signal.addEventListener('abort', stop);
    try {
      const r = await fetch(`${FLOOR}/v1/room/${room}?${new URLSearchParams({ me, name, ...(as && { as: String(as) }), ...(test && { test: '1' }) })}`, { signal: one.signal, cache: 'no-store' });
      if (r.status === 400 || r.status === 429) return hears.shut(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'This room can’t be entered.');
      if (r.ok && r.body) await hear(r.body.pipeThrough(new TransformStream({ transform: (b, to) => { last = Date.now(); to.enqueue(b); } })), all);
    } catch { /* It broke. The next round tries again. */ } finally {
      clearInterval(dog); signal.removeEventListener('abort', stop);
    }
    if (signal.aborted) return;
    hears.up(false);
    await new Promise((go) => setTimeout(go, wait));
    wait = Math.min(wait * 2, 8_000);
  }
}
