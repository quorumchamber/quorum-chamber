// The kernel of seat.c on the machine of whoever holds a seat: compiled here once, and used only if it gives the plain
// kernel's integers on the hardest inputs there are. Without a compiler, or on a chip without the instruction, seats stay
// with WebAssembly. Only for our own runs so far: the published package has no C in it and compiles nothing.
import { constants } from 'node:os';
import { compiledHere } from '../native.ts';
import { ACT_MAX } from '../real/arena.ts';
import { BLOCK, CHIP_ROWS, SeatMemory, sumsJs, type SeatChip } from './q4.ts';

export function loadSeatChip(file: string): SeatChip {
  const m = { exports: {} as SeatChip };
  process.dlopen(m, file, constants.dlopen.RTLD_NOW);
  return m.exports;
}

/** Null when this machine can't. `more` goes to the compiler. */
export function buildSeatChip(dir: string, log: (line: string) => void = () => {}, more: string[] = []): SeatChip | null {
  try {
    const from = new URL('./seat.c', import.meta.url);
    let file: string;
    // A compiler from before the matrix unit can still make the other half.
    try { file = compiledHere(from, dir, more); } catch { file = compiledHere(from, dir, [...more, '-DNO_UNIT']); }
    const chip = loadSeatChip(file);
    if (!sameSums(chip, { rows: 2 * CHIP_ROWS, cols: 3 * BLOCK, t: 5 }) || !sameSums(chip, { rows: 128, cols: 512, t: 3 })) throw new Error('it adds up differently');
    log('seats run on a kernel compiled for this chip');
    return chip;
  } catch (e) {
    log(`no kernel compiled for this chip (${(e as Error).message}); seats run on the WebAssembly one`);
    return null;
  }
}

/** One matrix both ways: its first two rows and inputs as large as they get, with either sign, and the rest of every size. */
export function sameSums(chip: SeatChip, { rows, cols, t }: { rows: number; cols: number; t: number }, draw: (n: number) => number = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n)): boolean {
  const n = rows * cols, w = Uint8Array.from({ length: n / 2 }, (_, i) => (i < cols / 2 ? 0x77 : i < cols ? 0x99 : ((draw(15) + 9) % 16) | (((draw(15) + 9) % 16) << 4)));
  const s = Uint8Array.from({ length: (n * 2) / BLOCK }, (_, i) => (i < (4 * cols) / BLOCK ? 255 : draw(256)));
  const q = Int16Array.from({ length: t * cols }, (_, i) => (i < cols ? ACT_MAX : i < 2 * cols ? -ACT_MAX : draw(2 * ACT_MAX + 1) - ACT_MAX)), x = { q, scale: new Float64Array(t), t, n: cols };
  const on = (kernel: SeatChip | null) => {
    const mem = new SeatMemory(t, { hidden: cols, inter: rows }, 'plain', kernel), m = { w: mem.alloc(w.length), s: mem.alloc(s.length), unit: new Float32Array(rows), rows, cols };
    mem.u8(m.w, w.length).set(w);
    mem.u8(m.s, s.length).set(s);
    mem.written(m);
    return kernel ? mem.sums(m, x, 0, t) : sumsJs(mem, m, x, 0, t);
  };
  const right = on(null);
  return on(chip).every((v, i) => v === right[i]);
}
let seed = 11;
