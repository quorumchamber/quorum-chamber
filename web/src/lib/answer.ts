/** What a token of an answer is around ``` fences: part of a fence's own line, code inside one, or neither. */
export function fenced(texts: string[]): ('fence' | 'code' | null)[] {
  const all = texts.join(''), ranges: [number, number][] = [...all.matchAll(/```[^\n]*\n?/g)].map((m) => [m.index, m.index + m[0].length]);
  let at = 0;
  return texts.map((t) => {
    const from = at;
    at += t.length;
    if (ranges.some(([a, b]) => from >= a && from < b)) return 'fence';
    return ranges.filter(([a]) => a < from).length % 2 ? 'code' : null;
  });
}

/** Which trip to the seats each token came back on, counting only trips that carried several. Null for one that came alone. */
export function together(toks: { pass?: [number, number] }[]): (number | null)[] {
  let trip = -1;
  return toks.map(({ pass }) => {
    if (!pass || pass[1] < 2) return null;
    if (pass[0] === 0) trip++;
    return trip;
  });
}
