// Text for a picture: made plain, and broken into lines that fit.

/** The answer as plain text: no code fences, no **, one line. */
export const plain = (t: string) => t.replace(/```[^\n]*(\n|$)/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

/** Up to `most` lines that fit `wide`, the last one cut with an ellipsis if there is more. `width` measures a string. */
export function fold(text: string, wide: number, most: number, width: (t: string) => number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (width(next) <= wide) { line = next; continue; }
    if (line) out.push(line);
    line = word;
    while (width(line) > wide) { let k = line.length - 1; while (k > 1 && width(line.slice(0, k)) > wide) k--; out.push(line.slice(0, k)); line = line.slice(k); }
  }
  if (line) out.push(line);
  if (out.length <= most) return out;
  let last = out[most - 1];
  while (last && width(`${last}…`) > wide) last = last.slice(0, -1);
  return [...out.slice(0, most - 1), `${last.replace(/[\s,.;:]+$/, '')}…`];
}

/** Which layers a holder sits in, the way a person says it. */
export function inLayers(seats: number[], layers: number, experts: number): [string, string] {
  const on = [...new Set(seats.map((v) => Math.floor(v / experts) + 1))].sort((a, b) => a - b), a = on[0], b = on[on.length - 1];
  if (on.length === 1) return ['My layer', `${a}`];
  return ['My layers', b - a + 1 !== on.length ? `${on.length} of ${layers}` : on.length === layers ? `all ${layers}` : on.length === 2 ? `${a} and ${b}` : `${a} to ${b}`];
}
