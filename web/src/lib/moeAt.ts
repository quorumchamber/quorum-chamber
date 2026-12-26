// Where the seats of the live demo's model stand in its files. The revision is fixed for good (moe.ts), so this never changes,
// and a tab can ask for its seat at once instead of reading the model's index and a file's table of contents first. The
// three matrices of a seat stand side by side: down, gate, up. Whatever is read is checked against the root on chain.
// Made from the files' own tables of contents; node/test/web-moe-at.test.ts has the hash of all of them.

export type At = { file: string; from: number; to: number };
const ONE = 3 * 1024 * 2048 * 2;
/** Layer, how many of its experts came before, file, first byte. Experts stand in the order of their names, 0, 1, 10, 11. */
const RUNS: [layer: number, before: number, file: number, at: number][] = [
  [0, 0, 1, 206190824], [1, 0, 1, 1045330152], [2, 0, 1, 1884469480], [3, 0, 1, 2723608808], [4, 0, 1, 3562748136], [5, 0, 1, 4401883368], [5, 40, 2, 1401598440], [5, 45, 1, 4901005544],
  [5, 46, 2, 1464513000], [5, 56, 1, 4913588456], [5, 57, 2, 1590342120], [5, 61, 1, 4926171368], [6, 0, 2, 1640681960], [7, 0, 2, 2479821288], [8, 0, 2, 3318960616], [9, 0, 2, 4158099944],
  [10, 0, 2, 152040], [11, 0, 2, 839287272], [11, 37, 3, 210352344], [11, 45, 2, 1300660712], [11, 46, 3, 311015640], [11, 56, 2, 1313243624], [11, 57, 3, 436844760], [11, 61, 2, 1325826536],
  [12, 0, 3, 487184600], [13, 0, 3, 1326323928], [14, 0, 3, 2165463256], [15, 0, 3, 3004602584],
];
/** Two seats have a matrix in one file and the others in the next. Those are looked up. */
const SPLIT = new Set([364, 745]);
const ORDER = Array.from({ length: 64 }, (_, e) => String(e)).sort();

export function seatAt(seat: number): At | null {
  if (SPLIT.has(seat)) return null;
  const layer = seat >> 6, before = ORDER.indexOf(String(seat & 63)), run = RUNS.findLast(([l, b]) => l === layer && b <= before);
  if (!run) return null;
  const from = run[3] + (before - run[1]) * ONE;
  return { file: `model-0000${run[2]}-of-00003.safetensors`, from, to: from + ONE - 1 };
}
/** The three matrices in the order a seat is packed: gate, up, down. */
export const cut = (b: Uint8Array<ArrayBuffer>) => { const n = ONE / 3; return [b.subarray(n, 2 * n), b.subarray(2 * n), b.subarray(0, n)]; };
