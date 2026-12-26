// What one layer keeps of a conversation, the short way GLM's authors designed (multi-head latent attention, DeepSeek-V2,
// arXiv 2405.04434): 512 numbers a word that keys and values are both made of, and 64 that say where the word stands. All
// heads share them, so a word of GLM-5.2 takes 2.3 KB a layer instead of the 131 KB its 64 keys and 64 values would.
//
// Nobody unpacks them to look back. A head's key matrix is turned around and goes on its question once, and its value matrix
// goes on the one mixture it ends up with, however many words there are to look at.
import { exp } from '../model/exp.ts';
import { NOTES_WASM } from './notes.wasm.ts';

type Kernels = {
  mem: WebAssembly.Memory;
  score: (q: number, k: number, n: number, blocks: number, out: number) => void;
  mix: (p: number, k: number, n: number, wide: number, blocks: number, sums: number) => void;
};
let compiled: WebAssembly.Module | undefined;

export type NotesShape = { heads: number; /** Numbers keys and values are made of. */ latent: number; /** Numbers of a word's place. */ rope: number; maxCtx: number };
/** For a layer walked a second time: it looks at all the first lap kept, and at its own words from number `from` on. */
export type Over = { first: Notes; from: number };

export class Notes {
  private readonly k: Kernels;
  private readonly n: number;
  private readonly at: { q: number; p: number; sums: number; notes: number };
  /** [block of eight words][place][word]. */
  readonly f32: Float32Array;

  constructor(readonly c: NotesShape) {
    const n = this.n = c.latent + c.rope, blocks = Math.ceil(c.maxCtx / 8), p = n * 4 + (-n * 4 & 63), sums = p + blocks * 32, notes = sums + c.latent * 32 + (-blocks * 32 & 63);
    this.at = { q: 0, p, sums, notes };
    this.k = new WebAssembly.Instance((compiled ??= new WebAssembly.Module(Buffer.from(NOTES_WASM, 'base64')))).exports as unknown as Kernels;
    this.k.mem.grow(Math.max(0, Math.ceil((notes + blocks * 8 * n * 4) / 65536) - 1)); // the size is fixed, so views on it stay good; pages are taken up as words come
    this.f32 = new Float32Array(this.k.mem.buffer, notes, blocks * 8 * n);
  }

  /** One word: what its keys and values are made of, and its place. */
  put(pos: number, latent: Float64Array, place: Float64Array) {
    const { f32, n, c } = this, lane = (pos >> 3) * 8 * n + (pos & 7);
    if (pos >= c.maxCtx) throw new Error(`there is room for ${c.maxCtx} words`);
    for (let d = 0; d < c.latent; d++) f32[lane + 8 * d] = latent[d];
    for (let d = 0; d < c.rope; d++) f32[lane + 8 * (c.latent + d)] = place[d];
  }

  /** What one word finds: every head's question, side by side, against the first `count` words. Gives back each head's mixture of them. */
  look(asked: Float32Array, count: number, inv: number, over?: Over): Float64Array {
    const { n, c: { heads, latent } } = this, all = new Float64Array(heads * latent);
    const banks = over ? [{ of: over.first, from: 0 }, { of: this as Notes, from: over.from }] : [{ of: this as Notes, from: 0 }];
    for (let h = 0; h < heads; h++) {
      const seen = banks.map(({ of: { k, at }, from }) => {
        const block = from >> 3, blocks = Math.ceil(count / 8) - block, buf = k.mem.buffer, p = new Float32Array(buf, at.p, blocks * 8);
        new Float32Array(buf, at.q, n).set(asked.subarray(h * n, (h + 1) * n));
        k.score(at.q, at.notes + block * 32 * n, n, blocks, at.p);
        const own = Float64Array.from(p.subarray(from - block * 8, count - block * 8), (v) => v * inv);
        p.fill(0);
        return { k, at, block, blocks, p, own, skip: from - block * 8 };
      });
      let max = -Infinity, sum = 0;
      for (const { own } of seen) for (const v of own) if (v > max) max = v;
      for (const { own } of seen) for (let j = 0; j < own.length; j++) sum += own[j] = exp(own[j] - max);
      for (const { k, at, block, blocks, p, own, skip } of seen) {
        for (let j = 0; j < own.length; j++) p[skip + j] = own[j] / sum;
        const sums = new Float32Array(k.mem.buffer, at.sums, latent * 8).fill(0);
        k.mix(at.p, at.notes + block * 32 * n, n, latent, blocks, at.sums);
        for (let d = 0; d < latent; d++) { let v = 0; for (let j = 0; j < 8; j++) v += sums[d * 8 + j]; all[h * latent + d] += v; }
      }
    }
    return all;
  }

  /** For an index (seek.ts): what the heads make of each of the first `count` words together. A head that is against a word says nothing. */
  worth(asked: Float32Array, open: Float64Array, count: number): Float64Array {
    const { k, n, at, c: { heads } } = this, all = new Float64Array(count), blocks = Math.ceil(count / 8), scale = 1 / Math.sqrt(n);
    for (let h = 0; h < heads; h++) {
      new Float32Array(k.mem.buffer, at.q, n).set(asked.subarray(h * n, (h + 1) * n));
      k.score(at.q, at.notes, n, blocks, at.p);
      const p = new Float32Array(k.mem.buffer, at.p, count), by = open[h];
      for (let i = 0; i < count; i++) all[i] += by * ((p[i] > 0 ? p[i] : 0) * scale);
    }
    return all;
  }

  /** These words of another conversation, side by side from the first place on. */
  gather(from: Notes, picks: Int32Array) {
    const { f32, n } = this;
    for (let i = 0; i < picks.length; i++) {
      const a = (picks[i] >> 3) * 8 * n + (picks[i] & 7), b = (i >> 3) * 8 * n + (i & 7);
      for (let d = 0; d < n * 8; d += 8) f32[b + d] = from.f32[a + d];
    }
  }

  /** The first `count` words of another conversation over this one's. The other one may have room for more or fewer. */
  copy(from: Notes, count: number) {
    if (count > this.c.maxCtx) throw new Error(`there is room for ${this.c.maxCtx} words`);
    this.f32.set(from.f32.subarray(0, Math.ceil(count / 8) * 8 * this.n));
  }
}
