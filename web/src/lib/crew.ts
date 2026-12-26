import { GLM_52, fits, type Big } from './fits.ts';

/** One computer somebody added: its memory, and what they call it. */
export type One = { gb: number; name: string };
export const MOST = 64, LONG = 16;

/** Letters, digits, spaces and a few marks; a name only has to be told from the next one. */
export const tidy = (name: string) => [...name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic} _-]/gu, '').replace(/\s+/g, ' ').trimStart()].slice(0, LONG).join('');

/** The whole crew in the part of a link that never reaches a server: #16.Kim~64.Lee~8 */
export const written = (crew: One[]) => crew.map(({ gb, name }) => (name.trim() ? `${gb}.${encodeURIComponent(name.trim())}` : `${gb}`)).join('~');

export function crewOf(hash: string, sizes: readonly number[]): One[] {
  return hash.replace(/^#/, '').split('~').flatMap((part) => {
    const [, gb, name = ''] = /^(\d{1,4})(?:\.(.*))?$/.exec(part) ?? [];
    // A link may carry a size the buttons don't have, a 36 GB laptop or a 192 GB desktop.
    if (!sizes.includes(Number(gb)) && !(Number(gb) >= 12 && Number(gb) <= 2048 && Number(gb) % 2 === 0)) return [];
    try { return [{ gb: Number(gb), name: tidy(decodeURIComponent(name)).trim() }]; } catch { return [{ gb: Number(gb), name: '' }]; }
  }).slice(0, MOST);
}

/** What a crew could hold of a model if all of that memory were free, and how many more computers of a size would finish it. */
export function held(crew: One[], size = 16, m: Big = GLM_52) {
  const gb = crew.reduce((n, c) => n + c.gb, 0), { alone, seats, share } = fits(gb, m);
  return { gb, whole: alone, seats, share, more: alone ? 0 : Math.ceil((m.wholeGB - gb) / size) };
}

/** Whose computer each part of the wheel is, in the order they came. With room to spare they share the seats by memory. */
export function slices(crew: One[], m: Big = GLM_52): { from: number; to: number }[] {
  const all = held(crew, 16, m);
  let gb = 0, from = 0;
  return crew.map((c) => { gb += c.gb; const to = Math.round((all.seats * gb) / all.gb), one = { from, to }; from = to; return one; });
}

export const listed = (crew: One[]) => {
  const names = crew.map((c) => c.name).filter(Boolean), rest = crew.length - Math.min(names.length, 3), first = names.slice(0, 3);
  if (!first.length) return crew.length === 1 ? 'One computer is' : `${crew.length} computers are`;
  const all = rest ? [...first, rest === 1 ? 'one more' : `${rest} more`] : first;
  return all.length === 1 ? `${all[0]} is` : `${all.slice(0, -1).join(', ')} and ${all.at(-1)} are`;
};
