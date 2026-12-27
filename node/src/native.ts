// The C kernels of native.c on a server of ours: compiled once for the chip it runs on, and used only if they give the plain
// kernels' integers on the hardest inputs there are. Where there is no compiler, or no such chip, the WebAssembly ones do it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { constants, cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { bytesJs } from './glm/pack8.ts';
import { hardest, hardestInputs } from './glm/q4.ts';
import { ACT_MAX, Arena, middle, narrow, W_MAX, type QBatch, type RowsKernel } from './real/arena.ts';
import { Past, pastOn, type PastKernel } from './real/past.ts';

export type Native = RowsKernel & PastKernel & {
  take(base: number, x: number, t: number, cols: number, fix: number): void;
  matmul(base: number, w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix: number): void;
  /** The same with a byte a weight (glm/pack8.ts). */
  bytes(base: number, w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix: number): void;
};

/** Compiles a C file for this chip into `dir`, or finds it there from last time. Throws when this machine can't. `more` goes to the compiler. */
export function compiledHere(from: URL, dir: string, more: string[] = []): string {
  if (!existsSync(from)) throw new Error(`${from.pathname.split('/').at(-1)} is not here`);
  const chip = `${process.platform} ${process.arch} ${cpus()[0]?.model}`, file = join(resolve(dir), `kernel-${createHash('sha256').update(readFileSync(from)).update([chip, ...more].join(' ')).digest('hex').slice(0, 16)}.node`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const how = ['-O3', '-march=native', '-std=gnu11', '-ffp-contract=off', '-fPIC', '-shared', '-fvisibility=hidden', ...more, ...(process.platform === 'darwin' ? ['-undefined', 'dynamic_lookup'] : [])];
  const made = spawnSync(process.env.CC ?? 'cc', [...how, '-o', `${file}.part`, from.pathname], { encoding: 'utf8', timeout: 60_000 });
  if (made.status !== 0) throw new Error((made.stderr || made.error?.message || 'the compiler stopped').trim().split('\n')[0]);
  renameSync(`${file}.part`, file);
  return file;
}

/** Compiles the kernel into `dir`, or finds it there from last time. Null when this machine can't. */
export function buildNative(dir: string, log: (line: string) => void = () => {}, more: string[] = []): string | null {
  try {
    const file = compiledHere(new URL('./native.c', import.meta.url), dir, more), kernel = loadNative(file);
    if (!agrees(kernel)) throw new Error('it adds up differently');
    log(`kernel compiled for this chip: ${kernel.name}`);
    return file;
  } catch (e) {
    log(`no kernel compiled for this chip (${(e as Error).message}); the WebAssembly one it is`);
    return null;
  }
}

export function loadNative(file: string): Native {
  const m = { exports: {} as Omit<Native, 'file'> };
  process.dlopen(m, file, constants.dlopen.RTLD_NOW);
  return { ...m.exports, file };
}

/** Integer sums of a packed matrix's weights `w` and scales `s` times `q`'s vectors, as [vector][row], in memory made for it. */
export function sumsNative(k: Native, { rows, cols, t, w, s, q }: ReturnType<typeof hardestInputs>, how: 'matmul' | 'bytes' = 'matmul'): Float64Array {
  const line = (n: number) => Math.ceil(n / 64) * 64, sAt = line(w.length), xAt = sAt + line(s.length), fix = xAt + line(q.length * 2), out = fix + cols;
  const mem = new Uint8Array(new SharedArrayBuffer(out + t * rows * 8)), base = k.at(mem);
  mem.set(w); mem.set(s, sAt); new Int16Array(mem.buffer, xAt, q.length).set(q);
  k.take(base, xAt, t, cols, fix);
  k[how](base, 0, sAt, rows, cols, xAt, t, out, fix);
  return new Float64Array(mem.buffer, out, t * rows);
}

/** Whether the kernel adds up a byte a weight right: weights, scales and inputs as large as they get, then mixed, in whole and part scales. Asked apart from the rest, which does without it. */
export function addsBytes(k: Native): boolean {
  const rows = 4, t = 8;
  return [320, 512].every((cols) => {
    const n = Math.ceil(cols / 256), w = new Uint8Array(Int8Array.from({ length: rows * cols }, (_, i) => (i < cols ? 127 : i < 2 * cols ? -127 : ((i * 37) % 255) - 127)).buffer), s = Uint8Array.from({ length: rows * n * 2 }, (_, i) => (i < 6 * n ? 255 : (i * 91) % 256));
    const q = Int16Array.from({ length: t * cols }, (_, i) => (i < cols ? ACT_MAX : i < 2 * cols ? -ACT_MAX : ((i * 2477) % (2 * ACT_MAX + 1)) - ACT_MAX)), right = bytesJs(w, s, rows, cols, q, t);
    return sumsNative(k, { rows, cols, t, w, s, q }, 'bytes').every((v, i) => v === right[i]);
  });
}

function agrees(k: Native): boolean {
  const right = hardest('plain'), got = sumsNative(k, hardestInputs());
  if (!got.every((v, i) => v === right[i])) return false;
  // One row of int8 weights, five vectors: every product as large as it gets, with either sign.
  const cols = 2048, mem = new ArrayBuffer(cols * 11 + 20), sums = new Int32Array(mem, cols * 11 + (4 - (cols * 11) % 4) % 4, 5), base = k.at(new Uint8Array(mem));
  new Int8Array(mem, 0, cols).fill(-W_MAX);
  new Int16Array(mem, cols, cols * 5).forEach((_, i, x) => { x[i] = i < cols * 3 ? ACT_MAX : -ACT_MAX; });
  k.rows8(base, 0, 1, cols, cols, 5, sums.byteOffset, 0, 1);
  if (!sums.every((v, i) => v === (i < 3 ? -1 : 1) * W_MAX * ACT_MAX * cols)) return false;
  // Forty words of attention, where a sum added in any other order, or rounded once instead of twice, ends in other bits.
  const look = (kernel: Native | null) => {
    pastOn(kernel);
    try {
      const past = new Past({ layers: 1, heads: 2, headDim: 16, valueDim: 10, maxCtx: 64 }), some = (n: number, at: number) => Float64Array.from({ length: n }, (_, i) => Math.fround(Math.sin(i * 12.9898 + at * 78.233) * 3));
      for (let i = 0; i < 40; i++) past.put(0, i, some(32, i), some(20, i + 100));
      // Seven at once, one of them asking so hard that its shares run from almost everything to nothing at all.
      const seven = some(7 * 32, 777).map((v, i) => (i >> 5 === 2 ? v * 900 : v));
      return Float64Array.of(...past.attend(0, some(32, 777), 40, 0.25), ...past.attendAll(0, seven, 34, 0.25));
    } finally { pastOn(null); }
  };
  const want = look(null);
  return look(k).every((v, i) => v === want[i]) && between(k);
}

/** The work between two products: numbers of every size, on both sides of each place where e^x or rounding changes its way. */
function between(k: Native): boolean {
  const n = 320, small = { scratchInBytes: 1024, scratchOutBytes: 1024 }, plain = new Arena(small), mine = new Arena({ ...small, native: k });
  const edges = [0.3465735912322998, 1.0397205352783203, 3.725290298461914e-9, 1, 699.9999, 700, 705, 0].flatMap((v) => [v, -v, v * (1 + 2 ** -52), -v * (1 - 2 ** -52)]);
  const some = (by: number) => Float64Array.from({ length: 3 * n }, (_, i) => (i % n < edges.length ? edges[i % n] : Math.sin(i * 12.9898 + by) * 10 ** ((i % 9) - 6 + (i % n > 200 ? 1 : 0))));
  const x = some(1), up = some(2).map((v) => v / 100), w = some(3).subarray(0, n), halves = Float64Array.from({ length: n }, (_, i) => (i ? i - n / 2 + 0.5 : ACT_MAX));
  const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => Object.is(v, b[i]) || v === b[i]), twins = (a: QBatch, b: QBatch) => same(a.q, b.q) && same(a.scale, b.scale);
  const [a, b] = [plain, mine].map((on) => narrow(on, x, n, w, 1e-5));
  return same(a.y, b.y) && twins(a.x, b.x) && twins(narrow(plain, halves, n).x, narrow(mine, halves, n).x) && twins(middle(plain, x, up, n), middle(mine, x, up, n));
}
