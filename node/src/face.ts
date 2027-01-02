// A seat's face in a terminal. Its fingerprint is 256 bits and the face has 256 places, eight rows of a half circle around the
// floor, laid out exactly as quorumchamber.com draws them (web/src/lib/face.ts). Here every place is half a character: the top
// or the bottom of a block, so a line of text holds two rows of them. Lit where the bit is 1, in the chamber's colors.
const ROWS = [18, 22, 26, 30, 34, 38, 42, 46], INNER = 5.6, STEP = 1.08, OUTER = INNER + STEP * (ROWS.length - 1);

/** The 256 places, from the inner row out and from left to right: the middle of the floor is 0, 0 and up is negative. */
export const PLACES = ROWS.flatMap((n, k) => Array.from({ length: n }, (_, i) => {
  const t = i / (n - 1), a = Math.PI * (1 - t), r = (INNER + STEP * k) / OUTER;
  return { x: r * Math.cos(a), y: -r * Math.sin(a), t };
}));

/** Which places are lit: the first byte first, and its highest bit first. */
export const litBy = (print: Uint8Array): boolean[] => Array.from({ length: 256 }, (_, i) => ((print[i >> 3] >> (7 - (i & 7))) & 1) === 1);

const STOPS: [number, number, number, number][] = [[0, 154, 107, 255], [0.34, 91, 124, 255], [0.67, 34, 181, 236], [1, 63, 224, 164]];
const spectrum = (t: number): [number, number, number] => {
  for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) {
    const [a, ...p] = STOPS[i - 1], [b, ...q] = STOPS[i], k = (t - a) / (b - a);
    return [0, 1, 2].map((c) => Math.round(p[c] + (q[c] - p[c]) * k)) as [number, number, number];
  }
  return [STOPS[3][1], STOPS[3][2], STOPS[3][3]];
};
/** The nearest of the 256 colors most terminals have. */
const code = ([r, g, b]: [number, number, number]) => 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5);
const DIM = 238, FLOOR = 255;

/** Where each place falls on a grid `width` characters wide: a column, and a row of half characters counted from the top. */
export function grid(width: number) {
  const rows = Math.round((width - 1) / 2) + 1, at = PLACES.map((p) => ({ col: Math.round(((p.x + 1) / 2) * (width - 1)), half: Math.round((p.y + 1) * (rows - 1)) }));
  return { rows, at, floor: { col: Math.round((width - 1) / 2), half: rows - 1 } };
}

/** The face as lines of text, `width` characters wide and about half as many lines tall. Needs a terminal with colors. */
export function faceLines(print: Uint8Array, width = 73): string[] {
  const lit = litBy(print), { rows, at, floor } = grid(width), cell = new Map<number, number>();
  at.forEach((p, i) => cell.set(p.half * width + p.col, lit[i] ? code(spectrum(PLACES[i].t)) : DIM));
  cell.set(floor.half * width + floor.col, FLOOR);
  const lines: string[] = [];
  for (let h = 0; h < rows; h += 2) {
    let line = '';
    for (let c = 0; c < width; c++) {
      const top = cell.get(h * width + c), low = h + 1 < rows ? cell.get((h + 1) * width + c) : undefined;
      if (top === undefined && low === undefined) line += ' ';
      else if (low === undefined) line += `\x1b[38;5;${top}m▀\x1b[0m`;
      else if (top === undefined) line += `\x1b[38;5;${low}m▄\x1b[0m`;
      else line += `\x1b[38;5;${top};48;5;${low}m▀\x1b[0m`;
    }
    lines.push(`  ${line.replace(/ +$/, '')}`);
  }
  return lines;
}
