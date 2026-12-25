import { printOf } from '../src/ahead.ts';

/** A table the way devtools/ngram/build.py writes it. */
export function table(rows: [tokens: number[], next: number, chance: number][]): Uint8Array {
  const all = rows.map(([t, next, chance]) => ({ p: printOf(t, t.length), next, chance })).sort((x, y) => x.p[0] - y.p[0] || x.p[1] - y.p[1]), n = all.length;
  const b = new Uint8Array(8 + 65_537 * 4 + n * 7), v = new DataView(b.buffer);
  v.setUint32(0, 0x31484151, true); v.setUint32(4, n, true);
  for (let i = 0, at = 0; i <= 65_536; i++) { while (at < n && all[at].p[0] < i) at++; v.setUint32(8 + i * 4, at, true); }
  all.forEach((e, i) => { v.setUint32(8 + 65_537 * 4 + i * 4, e.p[1], true); v.setUint16(8 + 65_537 * 4 + n * 4 + i * 2, e.next, true); b[8 + 65_537 * 4 + n * 6 + i] = Math.round(e.chance * 255); });
  return b;
}
