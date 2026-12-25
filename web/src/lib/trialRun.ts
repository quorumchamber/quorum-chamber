// Putting this browser's cores to work on a made-up seat in GLM-5.2's shape: trial.worker.ts is what each of them runs.
import type { Ask, Tell } from './trial.worker';

/** Cores to use and copies of the seat for each: a phone gets fewer, because every copy is 20 MB. */
export function room(): { cores: number; copies: number } {
  const cores = Math.max(1, navigator.hardwareConcurrency || 1), gb = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return matchMedia('(pointer: coarse)').matches || gb <= 4 ? { cores: Math.min(4, cores), copies: 1 } : { cores: Math.min(8, cores), copies: 3 };
}

export const hire = () => new Worker(new URL('./trial.worker.ts', import.meta.url), { type: 'module' });

/** Sends one message and waits for the answer that ends it. */
export const ask = (w: Worker, m: Ask, onRunning?: (calls: number, ms: number) => void) => new Promise<Extract<Tell, { at: 'ready' | 'ran' | 'none' }>>((ok, no) => {
  w.onmessage = ({ data }: MessageEvent<Tell>) => (data.at === 'running' ? onRunning?.(data.calls, data.ms) : ok(data));
  w.onerror = () => no(new Error('the worker stopped'));
  w.postMessage(m);
});
