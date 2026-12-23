// Makes one real GLM-5.2 expert into a seat in this browser: 75.5 MB straight from the model authors' files, packed to
// 20.1 MB, and held against the fingerprint published for that seat. Nothing passes through a server of ours.
import { Checkpoint, FIRST, GLM_REPO, LAYERS, PER } from './checkpoint';
import { BLOCK, matrixBytes } from './pack4';
import type { Heard, Piece } from './real.worker';
import { HIDDEN, INTER } from './trial';

export const REAL_SEATS = PER * LAYERS;
export const placeOf = (seat: number) => ({ layer: FIRST + Math.floor(seat / PER), expert: seat % PER });
const PARTS = [['gate', INTER, HIDDEN], ['up', INTER, HIDDEN], ['down', HIDDEN, INTER]] as const;
/** What has to be read: 16 bits a weight, 37.7 million weights. */
export const READ_BYTES = PARTS.reduce((n, [, r, c]) => n + r * c * 2, 0);

export type Made = { blob: Uint8Array<ArrayBuffer>; print: string; same: boolean; readMs: number; packMs: number };
export type Progress = { at: 'find' } | { at: 'read'; bytes: number } | { at: 'pack' } | { at: 'check' };

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');

/** The fingerprint of a seat: its number and its bytes, hashed the way the root on chain is built (node/src/model/merkle.ts). */
export async function leaf(seat: number, blob: Uint8Array): Promise<Uint8Array> {
  const name = new TextEncoder().encode('quorum/expert/1'), all = new Uint8Array(name.length + 4 + blob.length);
  all.set(name);
  new DataView(all.buffer).setUint32(name.length, seat, true);
  all.set(blob, name.length + 4);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
}

/** Reads, packs and checks a seat. `crew` gets every worker, so that whoever asked can call it off. */
export async function makeSeat(seat: number, on: (p: Progress) => void, crew: Worker[], base = GLM_REPO): Promise<Made> {
  on({ at: 'find' });
  const from = new Checkpoint(base), { layer, expert } = placeOf(seat);
  const [spots, prints] = await Promise.all([
    Promise.all(PARTS.map(([m, rows, cols]) => from.find(`model.layers.${layer}.mlp.experts.${expert}.${m}_proj.weight`).then((e): Piece => {
      if (e.dtype !== 'BF16' || e.shape[0] !== rows || e.shape[1] !== cols) throw new Error('the model file is not laid out as expected');
      return { base, file: e.file, from: e.from, to: e.to, rows, cols };
    }))),
    fetch('/glm-5.2.prints').then(async (r) => { if (!r.ok) throw new Error('the published prints did not load'); return new Uint8Array(await r.arrayBuffer()); }),
  ]);
  const t0 = performance.now();
  let bytes = 0, reading = 3, readMs = 0, packMs = 0;
  on({ at: 'read', bytes });
  const parts = await Promise.all(spots.map((p) => new Promise<Uint8Array<ArrayBuffer>>((ok, no) => {
    const w = new Worker(new URL('./real.worker.ts', import.meta.url), { type: 'module' });
    crew.push(w);
    w.onerror = () => no(new Error('the worker stopped'));
    w.onmessage = ({ data: h }: MessageEvent<Heard>) => {
      if (h.at === 'read') { bytes += h.bytes; if (reading) on({ at: 'read', bytes: Math.min(bytes, READ_BYTES) }); }
      else if (h.at === 'packing') { if (--reading === 0) { readMs = performance.now() - t0; on({ at: 'pack' }); } }
      else if (h.at === 'packed') { packMs = Math.max(packMs, h.ms); w.terminate(); ok(h.blob); }
      else no(new Error(h.why));
    };
    w.postMessage(p);
  })));
  on({ at: 'check' });
  const blob = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (blob.set(p, at), at + p.length), 0);
  const got = await leaf(seat, blob), known = prints.subarray(seat * 32, seat * 32 + 32);
  return { blob, print: hex(got), same: known.length === 32 && got.every((v, i) => v === known[i]), readMs, packMs };
}

/** How wide and tall a portrait is. */
export const PORTRAIT = { w: 512, h: 224 };
const TONES = [[9, 13, 22], [74, 44, 160], [70, 104, 240], [35, 176, 226], [98, 232, 176], [240, 255, 226]];

/**
 * A picture of the expert. Every dot is how large the weights are in a few blocks of 64, read from the packed seat's own
 * scales: gate and up on top, 96 blocks tall, down below them. No two experts look alike.
 */
export function portrait(blob: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const { w, h } = PORTRAIT, tall = new Float64Array(w * h), view = new DataView(blob.buffer, blob.byteOffset, blob.length);
  let at = 0, y0 = 0;
  for (const [, rows, cols] of PARTS) {
    const blocks = cols / BLOCK, sAt = at + (rows * cols) / 2, uAt = sAt + rows * blocks * 2, per = rows / w, part = new Float64Array(w * blocks);
    for (let r = 0; r < rows; r++) {
      const unit = view.getFloat32(uAt + r * 4, true), x = Math.floor(r / per);
      for (let b = 0; b < blocks; b++) part[b * w + x] += (view.getUint16(sAt + (r * blocks + b) * 2, true) * unit) / per;
    }
    // Each matrix is toned by its own range, so that a quiet one still shows.
    const sorted = part.map((v) => Math.log(v + 1e-12)).sort(), low = sorted[Math.floor(sorted.length * 0.01)], high = sorted[Math.floor(sorted.length * 0.995)];
    part.forEach((v, i) => { tall[y0 * w + i] = Math.min(1, Math.max(0, (Math.log(v + 1e-12) - low) / (high - low || 1))); });
    at += matrixBytes(rows, cols);
    y0 += blocks;
  }
  const out = new Uint8ClampedArray(w * h * 4);
  tall.forEach((v, i) => {
    const k = v * (TONES.length - 1), a = Math.min(TONES.length - 2, Math.floor(k));
    for (let c = 0; c < 3; c++) out[i * 4 + c] = TONES[a][c] + (TONES[a + 1][c] - TONES[a][c]) * (k - a);
    out[i * 4 + 3] = 255;
  });
  return out;
}
