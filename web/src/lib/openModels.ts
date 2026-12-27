import data from '../data/open-models.json';
import { EXPERTS_GB, WHOLE_GB, roomIn } from './fits.ts';

/** An open model as a room of seats: `rows` layers that carry experts, `per` experts in each, `topK` of them called for a word. */
export type Room = { id: string; name: string; rows: number; per: number; topK: number; seats: number; opened: string; params: number };

/** What people call it: the repository name without the maker, the size of the active part or the hyphens. */
export function plainName(id: string): string {
  const n = id.slice(id.indexOf('/') + 1).replace(/-A\d+B(?=-|$)/, '');
  return n.startsWith('GLM-') ? n.replace(/^(GLM-[\d.]+)-/, '$1 ') : n.replace(/-/g, ' ');
}

export const READ = data.read;
export const ROOMS: Room[] = data.models.map((m) => ({
  id: m.id, name: plainName(m.id), rows: m.expertLayers, per: m.experts, topK: m.topK, seats: m.expertLayers * m.experts, opened: m.opened, params: m.params,
}));

/** As many seats in each layer as one word calls, picked by a fixed shuffle: how many wake is the model's, which ones is not. */
export function sampleWord(room: Room): number[][] {
  let x = 2166136261;
  for (const c of room.id) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; };
  return Array.from({ length: room.rows }, () => {
    const on = new Set<number>();
    while (on.size < room.topK) on.add(Math.floor(next() * room.per));
    return [...on];
  });
}

const PACKED = ROOMS.find((r) => r.id === 'zai-org/GLM-5.2')!.params;

/** What a computer with this much memory could keep of a model if all of it were free. GLM-5.2 is the one we packed to 4 bits ourselves; the others take its size for each parameter. */
export function roomFits(room: Room, gb: number) {
  const experts = room.rows * room.per, scale = room.params / PACKED, whole = WHOLE_GB * scale, has = roomIn(gb), alone = has >= whole;
  return { alone, share: alone ? 1 : Math.min(0.99, Math.floor((has * experts) / (EXPERTS_GB * scale)) / experts), computers: Math.ceil(whole / has) };
}

/** How many experts wide a shelf is: the widest room and a GLM-5.2 beside it. */
export const SHELF = 896 + 256;

/** Rooms side by side, widest first, each on the first shelf with space left. */
export function shelve(rooms: Room[], width = SHELF, most = 4): Room[][] {
  const rows: Room[][] = [];
  for (const r of [...rooms].sort((a, b) => b.per - a.per || b.rows - a.rows)) {
    const row = rows.find((x) => x.length < most && x.reduce((n, y) => n + y.per, r.per) <= width);
    if (row) row.push(r); else rows.push([r]);
  }
  return rows;
}
