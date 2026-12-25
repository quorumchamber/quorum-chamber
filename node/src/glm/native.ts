// The C kernel of native.c on a server of ours: compiled once for the chip it runs on, and used only if it gives the plain
// kernel's integers on the hardest inputs there are. Where there is no compiler, or no such chip, the WebAssembly one does it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { constants, cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { hardest, hardestInputs } from './q4.ts';

export type Native = {
  name: string;
  /** Where a view's memory is. It must outlive every use of the number. */
  at(view: Uint8Array): number;
  take(base: number, x: number, t: number, cols: number, fix: number): void;
  matmul(base: number, w: number, s: number, rows: number, cols: number, x: number, t: number, out: number, fix: number): void;
};

/** Compiles the kernel into `dir`, or finds it there from last time. Null when this machine can't. `more` goes to the compiler. */
export function buildNative(dir: string, log: (line: string) => void = () => {}, more: string[] = []): string | null {
  const from = new URL('./native.c', import.meta.url);
  try {
    if (!existsSync(from)) throw new Error('native.c is not here');
    const chip = `${process.platform} ${process.arch} ${cpus()[0]?.model}`, file = join(resolve(dir), `kernel-${createHash('sha256').update(readFileSync(from)).update([chip, ...more].join(' ')).digest('hex').slice(0, 16)}.node`);
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      const how = ['-O3', '-march=native', '-std=gnu11', '-fPIC', '-shared', '-fvisibility=hidden', ...more, ...(process.platform === 'darwin' ? ['-undefined', 'dynamic_lookup'] : [])];
      const made = spawnSync(process.env.CC ?? 'cc', [...how, '-o', `${file}.part`, from.pathname], { encoding: 'utf8', timeout: 60_000 });
      if (made.status !== 0) throw new Error((made.stderr || made.error?.message || 'the compiler stopped').trim().split('\n')[0]);
      renameSync(`${file}.part`, file);
    }
    const kernel = loadNative(file);
    if (!agrees(kernel)) throw new Error('it adds up differently');
    log(`kernel compiled for this chip: ${kernel.name}`);
    return file;
  } catch (e) {
    log(`no kernel compiled for this chip (${(e as Error).message}); the WebAssembly one it is`);
    return null;
  }
}

export function loadNative(file: string): Native {
  const m = { exports: {} as Native };
  process.dlopen(m, file, constants.dlopen.RTLD_NOW);
  return m.exports;
}

/** Integer sums of a packed matrix's weights `w` and scales `s` times `q`'s vectors, as [vector][row], in memory made for it. */
export function sumsNative(k: Native, { rows, cols, t, w, s, q }: ReturnType<typeof hardestInputs>): Float64Array {
  const line = (n: number) => Math.ceil(n / 64) * 64, sAt = line(w.length), xAt = sAt + line(s.length), fix = xAt + line(q.length * 2), out = fix + cols;
  const mem = new Uint8Array(new SharedArrayBuffer(out + t * rows * 8)), base = k.at(mem);
  mem.set(w); mem.set(s, sAt); new Int16Array(mem.buffer, xAt, q.length).set(q);
  k.take(base, xAt, t, cols, fix);
  k.matmul(base, 0, sAt, rows, cols, xAt, t, out, fix);
  return new Float64Array(mem.buffer, out, t * rows);
}

function agrees(k: Native): boolean {
  const right = hardest('plain'), got = sumsNative(k, hardestInputs());
  return got.length === right.length && got.every((v, i) => v === right[i]);
}
