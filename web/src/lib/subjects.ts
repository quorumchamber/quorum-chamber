/** What each seat of the live demo's model is called for: measured by reading short texts on twelve subjects with it
 *  (node/devtools/olmoe-topics.ts, docs/olmoe). */
export type Subjects = {
  names: string[];
  /** The part of a subject's words that called a seat, 0 to 1. */
  rate: (seat: number, subject: number) => number;
  /** The subject a seat is called for, or null when no subject stands out. */
  favorite: (seat: number) => number | null;
};

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
let kept: Promise<Subjects> | null = null;

export function getSubjects(): Promise<Subjects> {
  kept ??= fetch('/olmoe.subjects.json').then(async (r) => {
    if (!r.ok) throw new Error(`subjects: ${r.status}`);
    const j = (await r.json()) as { names: string[]; rate: string; favorite: string }, rate = bytes(j.rate), favorite = bytes(j.favorite), n = j.names.length;
    return { names: j.names, rate: (s: number, i: number) => rate[s * n + i] / 200, favorite: (s: number) => (favorite[s] === 255 ? null : favorite[s]) };
  }).catch((e) => { kept = null; throw e; });
  return kept;
}

/** The twelfth of the color wheel a subject has on the map, in a chip and in a bar. */
export const subjectHue = (i: number, alpha = 1) => `hsla(${[205, 262, 28, 224, 348, 292, 48, 142, 186, 12, 168, 320][i % 12]}, 92%, 68%, ${alpha})`;

export const slug = (name: string) => name.toLowerCase().replace(/ /g, '-');
/** How often the other subjects call a seat, on average. */
export const elsewhere = (is: Subjects, seat: number, subject: number) => is.names.reduce((a, _, i) => (i === subject ? a : a + is.rate(seat, i)), 0) / (is.names.length - 1);
/** The seats that lean toward a subject, keenest first. */
export function leaning(is: Subjects, subject: number, seats = 1024): number[] {
  const lift = (s: number) => is.rate(s, subject) / (elsewhere(is, s, subject) + 0.01);
  return Array.from({ length: seats }, (_, i) => i).filter((i) => is.favorite(i) === subject).sort((a, b) => lift(b) - lift(a) || a - b);
}

/** A subject's name in the middle of a sentence. Languages keep their capital. */
export const spoken = (name: string) => (/Korean|Spanish/.test(name) ? name : name.toLowerCase());

/** "9 of them lean toward Korean, 7 toward code and 6 toward small talk." The three subjects most of these seats are called for. */
export function leanings(is: Subjects, seats: number[]): string {
  const by = new Map<number, number>();
  for (const x of seats) { const f = is.favorite(x); if (f !== null) by.set(f, (by.get(f) ?? 0) + 1); }
  const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([i, k]) => [k.toLocaleString('en-US'), spoken(is.names[i])] as const);
  if (!top.length) return '';
  if (seats.length === 1) return `The model calls it most for ${top[0][1]}.`;
  const parts = top.map(([k, name], i) => (i ? `${k} toward ${name}` : `${k} of them ${k === '1' ? 'leans' : 'lean'} toward ${name}`));
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}
