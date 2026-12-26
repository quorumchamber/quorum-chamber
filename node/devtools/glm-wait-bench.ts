// What a layer of GLM-5.2 costs the floor besides its seats, and what is left of it when the floor does its own expert
// while the seats' answers are on their way. Made-up numbers of the model's own shape, packed the way the real ones are.
//   npx tsx devtools/glm-wait-bench.ts [threads, default 4] [--wasm]
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as soon, setTimeout as after } from 'node:timers/promises';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { FloorLayer, GLM_FLOOR as S, reading } from '../src/glm/floor.ts';
import { floorBytes, packed, widest } from '../src/glm/packed.ts';
import { buildNative } from '../src/native.ts';

const [threads = 4] = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number), native = process.argv.includes('--wasm') ? null : buildNative(join(tmpdir(), 'quorum-kernels'));
let h = 1;
const next = () => (h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296 - 0.5, some = (n: number, by: number) => Float32Array.from({ length: n }, () => next() * by);
const from = { vector: async (_: string, n: number) => some(n, 0.2).map((v) => 1 + v), rows: async (_: string, a: number, b: number, _r: number, cols: number) => some((b - a) * cols, 2 / Math.sqrt(cols)) };
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
const on = await FloorThreads.open(threads, widest(S), Math.ceil((2 * floorBytes(S)) / S.layers), native), mats = packed(from, { shape: S, threads: on, passes: on.bytes ? 'bytes' : 2 });
try {
  const layer = await FloorLayer.read(from, 40, S, mats), kept = reading(S, 1100, 40);
  for (let i = 0; i < kept.notes!.f32.length; i++) kept.notes!.f32[i] = ((Math.imul(i, 2654435761) >>> 0) / 4294967296 - 0.5) * 0.4;
  for (const words of [1, 4]) {
    const xs = Array.from({ length: words }, () => Float64Array.from(some(S.hidden, 2))), took: Record<string, number[]> = {}, time = <T>(what: string, go: () => T) => { const t = performance.now(), v = go(); (took[what] ??= []).push(performance.now() - t); return v; };
    const answer = Float64Array.from(some(S.hidden, 0.1));
    /** A whole layer, with answers that take `away` ms to come. */
    const whole = async (away: number, early: boolean) => {
      kept.count = 1000;
      const t = performance.now(), at = time('look back', () => layer.attend(xs, kept)), told = time('gate', () => layer.routes(at)), shown = told.map((a) => a.shown), back = after(away);
      if (early) await soon();
      const first = early ? time('own expert', () => layer.share(shown)) : null;
      await back;
      const own = first ?? time('own expert', () => layer.share(shown));
      time('add up', () => at.map((x, i) => layer.finish(x, shown[i], told[i].picks, new Map([...told[i].picks!.keys()].map((e) => [e, answer])), own[i])));
      return performance.now() - t;
    };
    for (const away of [2, 5, 20]) {
      const was: number[] = [], is: number[] = [];
      for (let i = 0; i < 40; i++) { was.push(await whole(away, false)); is.push(await whole(away, true)); }
      const [a, b] = [was, is].map((v) => (75 * mid(v)) / 1000);
      console.log(`${words} word${words > 1 ? 's' : ''}, answers after ${away} ms: 75 layers ${a.toFixed(2)} s with its own expert afterwards, ${b.toFixed(2)} s with it meanwhile (${((1 - b / a) * 100).toFixed(0)}% less)`);
    }
    console.log(`  a layer: ${Object.entries(took).map(([k, v]) => `${k} ${mid(v).toFixed(2)} ms`).join(', ')}`);
  }
  console.log(`${threads} threads, ${native ? 'C' : 'WebAssembly'}, load ${loadavg()[0].toFixed(1)}`);
} finally { await on.close(); }
