// Makes one real GLM-5.2 expert into a seat in this browser: 75.5 MB straight from the model authors' files, packed to
// 20.1 MB, and taken up fifteen hashes to the number Solana has for all 19,200. Nothing passes through a server of ours.
import { Checkpoint, FIRST, GLM_REPO, LAYERS, PER } from './checkpoint';
import { BLOCK, matrixBytes } from './pack4';
import type { Heard, Piece } from './real.worker';
import { HIDDEN, INTER } from './trial';
import { climb, fold, GLM_ID, listed } from './wordtrace';

export const REAL_SEATS = PER * LAYERS;
export const placeOf = (seat: number) => ({ layer: FIRST + Math.floor(seat / PER), expert: seat % PER });
const PARTS = [['gate', INTER, HIDDEN], ['up', INTER, HIDDEN], ['down', HIDDEN, INTER]] as const;
/** What has to be read: 16 bits a weight, 37.7 million weights. */
export const READ_BYTES = PARTS.reduce((n, [, r, c]) => n + r * c * 2, 0);

export type Made = { blob: Uint8Array<ArrayBuffer>; print: string; /** Where fifteen hashes took it. */ top: string; /** It adds up to Solana's number, or to the published one when Solana didn't answer. */ same: boolean; chain: { root: string; slot: number } | null; readMs: number; packMs: number };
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
  const from = new Checkpoint(base), { layer, expert } = placeOf(seat), solana = listed(GLM_ID).catch(() => null);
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
  // A computer does the three matrices side by side. A phone does one at a time, which takes a third of the memory.
  const phone = window.matchMedia('(pointer: coarse)').matches;
  const pack = (p: Piece) => new Promise<Uint8Array<ArrayBuffer>>((ok, no) => {
    const w = new Worker(new URL('./real.worker.ts', import.meta.url), { type: 'module' });
    crew.push(w);
    w.onerror = () => no(new Error('the worker stopped'));
    w.onmessage = ({ data: h }: MessageEvent<Heard>) => {
      if (h.at === 'read') { bytes += h.bytes; if (reading) on({ at: 'read', bytes: Math.min(bytes, READ_BYTES) }); }
      else if (h.at === 'packing') { if (--reading === 0) { readMs = performance.now() - t0; on({ at: 'pack' }); } }
      else if (h.at === 'packed') { packMs = phone ? packMs + h.ms : Math.max(packMs, h.ms); w.terminate(); ok(h.blob); }
      else no(new Error(h.why));
    };
    w.postMessage(p);
  });
  const parts: Uint8Array<ArrayBuffer>[] = [];
  if (phone) for (const p of spots) parts.push(await pack(p));
  else parts.push(...(await Promise.all(spots.map(pack))));
  on({ at: 'check' });
  const blob = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (blob.set(p, at), at + p.length), 0);
  const got = await leaf(seat, blob), rows = await fold(prints), top = hex(await climb(got, seat, rows)), book = await solana;
  return { blob, print: hex(got), top, same: top === (book ? book.root : hex(rows.at(-1)!)), chain: book && { root: book.root, slot: book.slot }, readMs, packMs };
}

/** A portrait seats an expert's neurons in a half circle, in order from left to right: 26 evenly spaced rows for the 2,048 of GLM-5.2. */
const INNER = 0.34, rowsFor = (neurons: number) => Math.round(26 * Math.sqrt(neurons / 2048));
export const NEURONS = INTER;
export function chairs(many = NEURONS): { x: number; y: number }[] {
  const rows = rowsFor(many), radii = Array.from({ length: rows }, (_, i) => INNER + ((1 - INNER) * i) / (rows - 1)), all = radii.reduce((a, b) => a + b, 0);
  let given = 0, sum = 0;
  const seats = radii.flatMap((r) => {
    sum += r;
    const n = Math.round((many * sum) / all) - given;
    given += n;
    return Array.from({ length: n }, (_, k) => ({ r, a: Math.PI * (1 - k / (n - 1)) }));
  });
  return seats.sort((p, q) => q.a - p.a || p.r - q.r).map(({ r, a }) => ({ x: Math.cos(a) * r, y: Math.sin(a) * r }));
}

export type Levels = { gate: ArrayLike<number>; up: ArrayLike<number> };
/** How large each neuron's weights are, 0 to 1 among its own expert: what opens it (gate) and what it carries (up). */
export function neurons(blob: Uint8Array, hidden = HIDDEN, inter = INTER): Levels {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.length), blocks = hidden / BLOCK;
  const [gate, up] = [0, matrixBytes(inter, hidden)].map((at) => {
    const sAt = at + (inter * hidden) / 2, uAt = sAt + inter * blocks * 2, size = new Float64Array(inter);
    for (let r = 0; r < inter; r++) {
      for (let b = 0; b < blocks; b++) size[r] += view.getUint16(sAt + (r * blocks + b) * 2, true);
      size[r] = Math.log(size[r] * view.getFloat32(uAt + r * 4, true) + 1e-12);
    }
    const order = size.slice().sort(), low = order[Math.floor(inter * 0.02)], high = order[Math.floor(inter * 0.995)];
    return size.map((v) => Math.min(1, Math.max(0, (v - low) / (high - low || 1))));
  });
  return { gate, up };
}

const TONES = [[30, 38, 58], [78, 56, 172], [70, 104, 240], [35, 176, 226], [98, 232, 176], [246, 255, 232]];
const tone = (v: number) => {
  const k = v * (TONES.length - 1), a = Math.min(TONES.length - 2, Math.floor(k));
  return `rgb(${TONES[a].map((c, i) => Math.round(c + (TONES[a + 1][i] - c) * (k - a))).join(' ')})`;
};

/** Draws the portrait, `w` wide with its middle at `cx` and its floor at `floor`. Colour is the gate, size is the up. */
export function drawPortrait(g: CanvasRenderingContext2D, { gate, up }: Levels, cx: number, floor: number, w: number) {
  const gap = ((w / 2) * (1 - INNER)) / (rowsFor(gate.length) - 1);
  chairs(gate.length).forEach(({ x, y }, i) => {
    g.fillStyle = tone(gate[i]);
    g.beginPath();
    g.arc(cx + (x * w) / 2, floor - (y * w) / 2, gap * (0.2 + 0.26 * up[i]), 0, Math.PI * 2);
    g.fill();
  });
}
